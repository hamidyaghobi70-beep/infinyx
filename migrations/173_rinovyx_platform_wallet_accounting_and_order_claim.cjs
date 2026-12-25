exports.shorthands = undefined;

/**
 * Platform-global wallet accounting journal and secure guest-order claiming.
 * This migration creates internal accounting evidence and ownership links only.
 * It does not grant or redeem credits and does not connect to any payment provider.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_rinovyx_wallet_executor')
       OR to_regclass('public.rinovyx_buyer_wallets') IS NULL
       OR to_regclass('public.rinovyx_buyer_wallet_ledger_entries') IS NULL
       OR to_regclass('public.rinovyx_public_order_receipt_confirmations') IS NULL
       OR to_regclass('public.orders') IS NULL
       OR to_regclass('public.users') IS NULL
       OR to_regclass('public.rinovyx_platform_wallet_accounts') IS NOT NULL
       OR to_regclass('public.rinovyx_buyer_order_account_links') IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.rinovyx_buyer_wallet_ledger_entries)
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_rinovyx_order_claim_executor') THEN
      RAISE EXCEPTION 'RINOVYX platform wallet accounting prerequisites are missing or already exist';
    END IF;
  END;
  $preflight$;

  ALTER TABLE public.rinovyx_public_order_receipt_confirmations
    ADD CONSTRAINT rinovyx_receipt_confirmation_identity_unique
    UNIQUE (confirmation_id, tenant_id, order_id);

  CREATE ROLE infinyx_rinovyx_order_claim_executor
    NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
  GRANT USAGE, CREATE ON SCHEMA public TO infinyx_rinovyx_order_claim_executor;

  CREATE TABLE public.rinovyx_buyer_order_account_links (
    link_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    buyer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    confirmation_id uuid NOT NULL UNIQUE,
    claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (tenant_id, order_id),
    FOREIGN KEY (tenant_id, order_id) REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    FOREIGN KEY (confirmation_id, tenant_id, order_id)
      REFERENCES public.rinovyx_public_order_receipt_confirmations(confirmation_id, tenant_id, order_id)
      ON DELETE RESTRICT
  );
  CREATE INDEX rinovyx_buyer_order_account_links_user_idx
    ON public.rinovyx_buyer_order_account_links(buyer_user_id, claimed_at DESC);
  ALTER TABLE public.rinovyx_buyer_order_account_links ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_buyer_order_account_links FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_buyer_order_account_links_owner_scope
    ON public.rinovyx_buyer_order_account_links
    USING (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''))
    WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''));
  REVOKE ALL ON public.rinovyx_buyer_order_account_links FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_buyer_order_account_links TO infinyx_rinovyx_order_claim_executor;
  GRANT SELECT ON public.orders, public.rinovyx_public_order_receipt_confirmations
    TO infinyx_rinovyx_order_claim_executor;
  -- PostgreSQL requires a narrow UPDATE privilege for SELECT ... FOR UPDATE.
  -- These columns are only lock targets; the claim function never changes them.
  GRANT UPDATE (order_id) ON public.orders TO infinyx_rinovyx_order_claim_executor;
  GRANT UPDATE (confirmation_id) ON public.rinovyx_public_order_receipt_confirmations
    TO infinyx_rinovyx_order_claim_executor;

  CREATE FUNCTION public.reject_rinovyx_buyer_order_account_link_mutation()
  RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX buyer order ownership links are immutable'
      USING ERRCODE = '23514';
  END;
  $function$;
  CREATE TRIGGER rinovyx_buyer_order_account_links_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_order_account_links
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_buyer_order_account_link_mutation();

  CREATE FUNCTION public.rinovyx_claim_public_order_for_buyer(requested_order uuid, requested_token_hash bytea)
  RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE actor uuid; confirmation_row record; existing_link record;
  BEGIN
    BEGIN actor := NULLIF(current_setting('app.user_id', true), '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Authenticated buyer context required' USING ERRCODE = '42501';
    END;
    IF actor IS NULL OR requested_order IS NULL OR requested_token_hash IS NULL
       OR octet_length(requested_token_hash) <> 32 THEN
      RAISE EXCEPTION 'Authenticated buyer and valid order credential required' USING ERRCODE = '42501';
    END IF;
    SELECT confirmation.confirmation_id, confirmation.tenant_id, confirmation.order_id
      INTO confirmation_row
      FROM public.rinovyx_public_order_receipt_confirmations confirmation
      JOIN public.orders orders
        ON orders.tenant_id = confirmation.tenant_id
       AND orders.order_id = confirmation.order_id
     WHERE confirmation.order_id = requested_order
       AND confirmation.token_hash = requested_token_hash
       AND confirmation.expires_at > clock_timestamp()
     FOR UPDATE OF confirmation, orders;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('kind', 'not_found_or_expired');
    END IF;
    SELECT buyer_user_id, confirmation_id INTO existing_link
      FROM public.rinovyx_buyer_order_account_links
     WHERE tenant_id = confirmation_row.tenant_id
       AND order_id = confirmation_row.order_id;
    IF FOUND THEN
      IF existing_link.buyer_user_id = actor
         AND existing_link.confirmation_id = confirmation_row.confirmation_id THEN
        RETURN jsonb_build_object('kind', 'already_claimed');
      END IF;
      RETURN jsonb_build_object('kind', 'already_claimed');
    END IF;
    INSERT INTO public.rinovyx_buyer_order_account_links(
      tenant_id, order_id, buyer_user_id, confirmation_id
    ) VALUES (
      confirmation_row.tenant_id, confirmation_row.order_id, actor, confirmation_row.confirmation_id
    );
    RETURN jsonb_build_object('kind', 'claimed');
  END;
  $function$;
  GRANT infinyx_rinovyx_order_claim_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  ALTER FUNCTION public.rinovyx_claim_public_order_for_buyer(uuid, bytea)
    OWNER TO infinyx_rinovyx_order_claim_executor;
  SET LOCAL ROLE infinyx_rinovyx_order_claim_executor;
  REVOKE ALL ON FUNCTION public.rinovyx_claim_public_order_for_buyer(uuid, bytea) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_claim_public_order_for_buyer(uuid, bytea) TO infinyx_app;
  RESET ROLE;

  CREATE TABLE public.rinovyx_platform_wallet_accounts (
    account_code varchar(40) PRIMARY KEY,
    account_name varchar(120) NOT NULL,
    account_type varchar(20) NOT NULL CHECK (account_type IN ('liability','expense','revenue','contra_revenue')),
    normal_balance varchar(6) NOT NULL CHECK (normal_balance IN ('debit','credit')) ,
    currency_code varchar(3) NOT NULL CHECK (currency_code = 'IRR'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  CREATE TABLE public.rinovyx_platform_wallet_journal_batches (
    batch_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_event_id uuid NOT NULL UNIQUE,
    operation varchar(24) NOT NULL CHECK (operation IN ('credit_grant','credit_redeem')) ,
    source_reference varchar(160) NOT NULL CHECK (length(btrim(source_reference)) BETWEEN 1 AND 160),
    idempotency_key varchar(128) NOT NULL UNIQUE
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code = 'IRR'),
    policy_version varchar(64) NOT NULL CHECK (length(btrim(policy_version)) BETWEEN 1 AND 64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  CREATE TABLE public.rinovyx_platform_wallet_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id uuid NOT NULL REFERENCES public.rinovyx_platform_wallet_journal_batches(batch_id) ON DELETE RESTRICT,
    account_code varchar(40) NOT NULL REFERENCES public.rinovyx_platform_wallet_accounts(account_code) ON DELETE RESTRICT,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code = 'IRR'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  ALTER TABLE public.rinovyx_buyer_wallet_ledger_entries
    ADD COLUMN journal_batch_id uuid NOT NULL UNIQUE
      REFERENCES public.rinovyx_platform_wallet_journal_batches(batch_id) ON DELETE RESTRICT;
  GRANT INSERT ON public.rinovyx_buyer_wallet_ledger_entries TO infinyx_rinovyx_wallet_executor;

  CREATE INDEX rinovyx_platform_wallet_journal_lines_batch_idx
    ON public.rinovyx_platform_wallet_journal_lines(batch_id, side);

  CREATE FUNCTION public.validate_rinovyx_buyer_wallet_journal_link()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE journal_row record; expected_operation text; expected_source_type text;
  BEGIN
    expected_operation := CASE
      WHEN NEW.entry_type IN ('credit_granted','administrative_credit') THEN 'credit_grant'
      WHEN NEW.entry_type IN ('credit_redeemed','administrative_debit') THEN 'credit_redeem'
      ELSE NULL
    END;
    expected_source_type := CASE
      WHEN NEW.entry_type = 'credit_granted' THEN 'platform_fee_refund'
      WHEN NEW.entry_type = 'credit_redeemed' THEN 'wallet_redemption'
      WHEN NEW.entry_type IN ('administrative_credit','administrative_debit') THEN 'approved_correction'
      ELSE NULL
    END;
    SELECT source_event_id, operation, source_reference, idempotency_key,
           amount_minor_units, currency_code, policy_version
      INTO journal_row
      FROM public.rinovyx_platform_wallet_journal_batches
     WHERE batch_id = NEW.journal_batch_id;
    IF NOT FOUND
       OR journal_row.source_event_id IS DISTINCT FROM NEW.entry_id
       OR journal_row.operation IS DISTINCT FROM expected_operation
       OR NEW.source_type IS DISTINCT FROM expected_source_type
       OR journal_row.source_reference IS DISTINCT FROM NEW.source_reference
       OR journal_row.idempotency_key IS DISTINCT FROM NEW.idempotency_key
       OR journal_row.amount_minor_units IS DISTINCT FROM NEW.amount_minor_units
       OR journal_row.currency_code IS DISTINCT FROM NEW.currency_code
       OR journal_row.policy_version IS DISTINCT FROM NEW.policy_version THEN
      RAISE EXCEPTION 'Buyer wallet ledger entry must link to its matching platform journal batch'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;
  GRANT infinyx_rinovyx_wallet_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_wallet_executor;
  ALTER FUNCTION public.validate_rinovyx_buyer_wallet_journal_link()
    OWNER TO infinyx_rinovyx_wallet_executor;
  CREATE TRIGGER rinovyx_buyer_wallet_ledger_journal_link
    BEFORE INSERT ON public.rinovyx_buyer_wallet_ledger_entries
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_buyer_wallet_journal_link();

  CREATE FUNCTION public.validate_rinovyx_platform_wallet_journal_ledger_link()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE target_batch_id uuid; target_event_id uuid; linked_count integer;
  BEGIN
    IF TG_TABLE_NAME = 'rinovyx_platform_wallet_journal_batches' THEN
      target_batch_id := NEW.batch_id;
      target_event_id := NEW.source_event_id;
    ELSE
      target_batch_id := NEW.journal_batch_id;
      target_event_id := NEW.entry_id;
    END IF;
    SELECT count(*) INTO linked_count
      FROM public.rinovyx_buyer_wallet_ledger_entries
     WHERE journal_batch_id = target_batch_id
       AND entry_id = target_event_id;
    IF linked_count <> 1 THEN
      RAISE EXCEPTION 'Every platform wallet journal batch must have exactly one matching immutable wallet ledger entry'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;
  ALTER FUNCTION public.validate_rinovyx_platform_wallet_journal_ledger_link()
    OWNER TO infinyx_rinovyx_wallet_executor;
  CREATE CONSTRAINT TRIGGER rinovyx_platform_wallet_journal_has_ledger_entry
    AFTER INSERT ON public.rinovyx_platform_wallet_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_platform_wallet_journal_ledger_link();
  CREATE CONSTRAINT TRIGGER rinovyx_buyer_wallet_ledger_has_journal
    AFTER INSERT ON public.rinovyx_buyer_wallet_ledger_entries
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_platform_wallet_journal_ledger_link();

  CREATE FUNCTION public.reject_rinovyx_platform_wallet_journal_mutation()
  RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX platform wallet accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;
  CREATE TRIGGER rinovyx_platform_wallet_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_platform_wallet_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_platform_wallet_journal_mutation();
  CREATE TRIGGER rinovyx_platform_wallet_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_platform_wallet_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_platform_wallet_journal_mutation();
  CREATE TRIGGER rinovyx_platform_wallet_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_platform_wallet_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_platform_wallet_journal_mutation();

  CREATE FUNCTION public.validate_rinovyx_platform_wallet_journal_balance()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE debit_total numeric; credit_total numeric; line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side='debit'),0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side='credit'),0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_platform_wallet_journal_lines
     WHERE batch_id = NEW.batch_id AND currency_code = NEW.currency_code;
    IF line_count <> 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Platform wallet journal batch must balance in IRR'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;
  CREATE CONSTRAINT TRIGGER rinovyx_platform_wallet_journal_balanced
    AFTER INSERT ON public.rinovyx_platform_wallet_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_platform_wallet_journal_balance();
  CREATE CONSTRAINT TRIGGER rinovyx_platform_wallet_journal_line_balanced
    AFTER INSERT ON public.rinovyx_platform_wallet_journal_lines
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_platform_wallet_journal_balance();

  INSERT INTO public.rinovyx_platform_wallet_accounts(account_code,account_name,account_type,normal_balance,currency_code) VALUES
    ('BUYER_WALLET_CREDIT_LIABILITY','Buyer wallet fee-credit liability','liability','credit','IRR'),
    ('PLATFORM_FEE_REMEDY_EXPENSE','Platform fee remedy expense','expense','debit','IRR'),
    ('PLATFORM_FEE_REVENUE','RINOVYX platform fee revenue','revenue','credit','IRR')
  ;

  CREATE FUNCTION public.rinovyx_post_platform_wallet_journal(
    requested_event_id uuid, requested_operation text, requested_source_reference text,
    requested_idempotency_key text, requested_amount bigint, requested_policy_version text
  ) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE batch_key uuid; debit_account text; credit_account text;
  BEGIN
    IF requested_event_id IS NULL
       OR requested_operation NOT IN ('credit_grant','credit_redeem')
       OR requested_source_reference IS NULL OR length(btrim(requested_source_reference)) NOT BETWEEN 1 AND 160
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
       OR requested_amount IS NULL OR requested_amount < 1
       OR requested_policy_version IS NULL OR length(btrim(requested_policy_version)) NOT BETWEEN 1 AND 64 THEN
      RAISE EXCEPTION 'Invalid platform wallet journal request' USING ERRCODE = '22023';
    END IF;
    IF requested_operation = 'credit_grant' THEN
      debit_account := 'PLATFORM_FEE_REMEDY_EXPENSE';
      credit_account := 'BUYER_WALLET_CREDIT_LIABILITY';
    ELSIF requested_operation = 'credit_redeem' THEN
      debit_account := 'BUYER_WALLET_CREDIT_LIABILITY';
      credit_account := 'PLATFORM_FEE_REVENUE';
    ELSE
      RAISE EXCEPTION 'Unsupported platform wallet journal operation' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.rinovyx_platform_wallet_journal_batches(
      source_event_id,operation,source_reference,idempotency_key,amount_minor_units,currency_code,policy_version
    ) VALUES (
      requested_event_id,requested_operation,requested_source_reference,requested_idempotency_key,
      requested_amount,'IRR',requested_policy_version
    ) ON CONFLICT DO NOTHING RETURNING batch_id INTO batch_key;
    IF batch_key IS NULL THEN
      SELECT batch_id INTO batch_key
        FROM public.rinovyx_platform_wallet_journal_batches
       WHERE source_event_id=requested_event_id
         AND operation=requested_operation
         AND source_reference=requested_source_reference
         AND idempotency_key=requested_idempotency_key
         AND amount_minor_units=requested_amount
         AND currency_code='IRR'
         AND policy_version=requested_policy_version;
      IF FOUND THEN RETURN batch_key; END IF;
      RAISE EXCEPTION 'Platform wallet journal idempotency conflict' USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.rinovyx_platform_wallet_journal_lines(batch_id,account_code,side,amount_minor_units,currency_code)
    VALUES
      (batch_key,debit_account,'debit',requested_amount,'IRR'),
      (batch_key,credit_account,'credit',requested_amount,'IRR');
    RETURN batch_key;
  END;
  $function$;
  ALTER FUNCTION public.rinovyx_post_platform_wallet_journal(uuid,text,text,text,bigint,text)
    OWNER TO infinyx_rinovyx_wallet_executor;

  REVOKE ALL ON public.rinovyx_platform_wallet_accounts,
    public.rinovyx_platform_wallet_journal_batches,
    public.rinovyx_platform_wallet_journal_lines FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_platform_wallet_journal_batches TO infinyx_rinovyx_wallet_executor;
  GRANT SELECT, INSERT ON public.rinovyx_platform_wallet_journal_lines TO infinyx_rinovyx_wallet_executor;
  GRANT SELECT ON public.rinovyx_platform_wallet_accounts TO infinyx_rinovyx_wallet_executor;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_buyer_order_account_link_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_platform_wallet_journal_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_platform_wallet_journal_balance() FROM PUBLIC;
  SET LOCAL ROLE infinyx_rinovyx_wallet_executor;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_buyer_wallet_journal_link() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_platform_wallet_journal_ledger_link() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_platform_wallet_journal_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_platform_wallet_journal(uuid,text,text,text,bigint,text) FROM PUBLIC, infinyx_app;

  COMMENT ON TABLE public.rinovyx_buyer_order_account_links IS
    'Immutable ownership claim for public storefront orders, established only by the order-specific buyer confirmation bearer credential.';
  COMMENT ON COLUMN public.rinovyx_buyer_wallet_ledger_entries.journal_batch_id IS
    'Mandatory one-to-one link to the balanced platform-global accounting journal batch for this wallet movement.';
  COMMENT ON TABLE public.rinovyx_platform_wallet_journal_batches IS
    'Platform-global double-entry subledger for buyer fee-credit liabilities; separate from seller tenant accounting.';
  COMMENT ON FUNCTION public.rinovyx_post_platform_wallet_journal(uuid,text,text,text,bigint,text) IS
    'Internal-only posting primitive. Grants and redemptions remain disabled until a governed remedy election and checkout workflow call it atomically with the buyer wallet ledger.';
  RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_order_claim_executor;
  REVOKE SET OPTION FOR infinyx_rinovyx_order_claim_executor FROM CURRENT_USER;
  REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_wallet_executor;
  REVOKE SET OPTION FOR infinyx_rinovyx_wallet_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 173 is forward-only to preserve buyer order ownership and platform wallet accounting evidence.');
};