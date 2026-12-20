exports.shorthands = undefined;

/**
 * RINOVYX V1 double-entry accounting and no-objection settlement.
 *
 * Forward-only. This migration deliberately creates accounting evidence from
 * trusted deposit-ledger events and posts the 7% commission atomically when
 * the delivery workflow reaches buyer_confirmed or auto_confirmed.
 * It never initiates a bank transfer: the 93% remainder is outside RINOVYX
 * custody and the 7% deposit is applied to the seller's commission.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_financial_accounts (
    account_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    account_code varchar(16) NOT NULL,
    account_name varchar(96) NOT NULL,
    account_type varchar(16) NOT NULL CHECK (account_type IN ('asset','liability','revenue','contra_revenue')),
    normal_balance varchar(6) NOT NULL CHECK (normal_balance IN ('debit','credit')),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (tenant_id, account_code, currency_code),
    UNIQUE (tenant_id, account_id, currency_code)
  );

  CREATE TABLE public.rinovyx_financial_journal_batches (
    batch_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    order_id uuid NOT NULL,
    source_event_id uuid NOT NULL,
    source_operation varchar(32) NOT NULL CHECK (source_operation IN (
      'deposit_received','commission_settlement','refund_obligation',
      'refund_completed','commission_reversal'
    )),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code),
    FOREIGN KEY (tenant_id, reversal_of_batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    CHECK (
      (source_operation = 'commission_reversal' AND reversal_of_batch_id IS NOT NULL)
      OR (source_operation <> 'commission_reversal' AND reversal_of_batch_id IS NULL)
    )
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint,
    requested_reversal_batch uuid
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
    original_settlement_batch uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}$'
       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    IF requested_operation = 'commission_reversal' THEN
      SELECT batch_id INTO original_settlement_batch
        FROM public.rinovyx_financial_journal_batches
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND source_operation = 'commission_settlement'
         AND currency_code = requested_currency;
      IF NOT FOUND OR requested_reversal_batch IS DISTINCT FROM original_settlement_batch THEN
        RAISE EXCEPTION 'Commission reversal must link to the original settlement batch'
          USING ERRCODE = '23514';
      END IF;
    ELSIF requested_reversal_batch IS NOT NULL THEN
      RAISE EXCEPTION 'Only a commission reversal may reference an original settlement batch'
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version, reversal_of_batch_id
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version,
      requested_reversal_batch
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    original_settlement_batch uuid;
    reversal_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units, NULL
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        SELECT batch_id INTO original_settlement_batch
          FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement';
        reversal_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, original_settlement_batch
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, NULL
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units, NULL
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units, NULL
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code)
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}$'
       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units, NULL
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};

       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code)
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}$'
       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code),
    FOREIGN KEY (tenant_id, reversal_of_batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    CHECK (
      (source_operation = 'commission_reversal' AND reversal_of_batch_id IS NOT NULL)
      OR (source_operation <> 'commission_reversal' AND reversal_of_batch_id IS NULL)
    )
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint,
    requested_reversal_batch uuid
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
    original_settlement_batch uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    IF requested_operation = 'commission_reversal' THEN
      SELECT batch_id INTO original_settlement_batch
        FROM public.rinovyx_financial_journal_batches
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND source_operation = 'commission_settlement'
         AND currency_code = requested_currency;
      IF NOT FOUND OR requested_reversal_batch IS DISTINCT FROM original_settlement_batch THEN
        RAISE EXCEPTION 'Commission reversal must link to the original settlement batch'
          USING ERRCODE = '23514';
      END IF;
    ELSIF requested_reversal_batch IS NOT NULL THEN
      RAISE EXCEPTION 'Only a commission reversal may reference an original settlement batch'
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version, reversal_of_batch_id
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version,
      requested_reversal_batch
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    original_settlement_batch uuid;
    reversal_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units, NULL
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        SELECT batch_id INTO original_settlement_batch
          FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement';
        reversal_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, original_settlement_batch
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, NULL
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units, NULL
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units, NULL
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code)
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}$'
       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units, NULL
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};

       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code)
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}$'
       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code),
    FOREIGN KEY (tenant_id, reversal_of_batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    CHECK (
      (source_operation = 'commission_reversal' AND reversal_of_batch_id IS NOT NULL)
      OR (source_operation <> 'commission_reversal' AND reversal_of_batch_id IS NULL)
    )
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint,
    requested_reversal_batch uuid
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
    original_settlement_batch uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    IF requested_operation = 'commission_reversal' THEN
      SELECT batch_id INTO original_settlement_batch
        FROM public.rinovyx_financial_journal_batches
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND source_operation = 'commission_settlement'
         AND currency_code = requested_currency;
      IF NOT FOUND OR requested_reversal_batch IS DISTINCT FROM original_settlement_batch THEN
        RAISE EXCEPTION 'Commission reversal must link to the original settlement batch'
          USING ERRCODE = '23514';
      END IF;
    ELSIF requested_reversal_batch IS NOT NULL THEN
      RAISE EXCEPTION 'Only a commission reversal may reference an original settlement batch'
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version, reversal_of_batch_id
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version,
      requested_reversal_batch
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    original_settlement_batch uuid;
    reversal_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units, NULL
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        SELECT batch_id INTO original_settlement_batch
          FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement';
        reversal_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, original_settlement_batch
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, NULL
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units, NULL
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units, NULL
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code)
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}$'
       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units, NULL
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};

       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code)
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}$'
       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code),
    FOREIGN KEY (tenant_id, reversal_of_batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    CHECK (
      (source_operation = 'commission_reversal' AND reversal_of_batch_id IS NOT NULL)
      OR (source_operation <> 'commission_reversal' AND reversal_of_batch_id IS NULL)
    )
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint,
    requested_reversal_batch uuid
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
    original_settlement_batch uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    IF requested_operation = 'commission_reversal' THEN
      SELECT batch_id INTO original_settlement_batch
        FROM public.rinovyx_financial_journal_batches
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND source_operation = 'commission_settlement'
         AND currency_code = requested_currency;
      IF NOT FOUND OR requested_reversal_batch IS DISTINCT FROM original_settlement_batch THEN
        RAISE EXCEPTION 'Commission reversal must link to the original settlement batch'
          USING ERRCODE = '23514';
      END IF;
    ELSIF requested_reversal_batch IS NOT NULL THEN
      RAISE EXCEPTION 'Only a commission reversal may reference an original settlement batch'
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version, reversal_of_batch_id
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version,
      requested_reversal_batch
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    original_settlement_batch uuid;
    reversal_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units, NULL
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        SELECT batch_id INTO original_settlement_batch
          FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement';
        reversal_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, original_settlement_batch
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, NULL
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units, NULL
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units, NULL
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code)
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}$'
       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units, NULL
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};

       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
),
    policy_version varchar(64) NOT NULL,
    reversal_of_batch_id uuid,
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, source_event_id, source_operation),
    UNIQUE (tenant_id, order_id, source_operation),
    UNIQUE (tenant_id, batch_id, currency_code)
  );

  CREATE TABLE public.rinovyx_financial_journal_lines (
    line_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    batch_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency_code varchar(3) NOT NULL,
    side varchar(6) NOT NULL CHECK (side IN ('debit','credit')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, batch_id, currency_code)
      REFERENCES public.rinovyx_financial_journal_batches(tenant_id, batch_id, currency_code)
      ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, account_id, currency_code)
      REFERENCES public.rinovyx_financial_accounts(tenant_id, account_id, currency_code)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_financial_journal_order_idx
    ON public.rinovyx_financial_journal_batches(tenant_id, order_id, posted_at);

  CREATE TABLE public.rinovyx_financial_settlement_holds (
    hold_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    hold_code varchar(48) NOT NULL,
    source_ref varchar(128) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    release_reason text,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, order_id, hold_code, source_ref),
    CHECK ((released_at IS NULL AND release_reason IS NULL)
        OR (released_at IS NOT NULL AND length(release_reason) BETWEEN 1 AND 500))
  );

  CREATE TABLE public.rinovyx_financial_outbox (
    outbox_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(48) NOT NULL,
    idempotency_key varchar(160) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    processed_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE INDEX rinovyx_financial_outbox_pending_idx
    ON public.rinovyx_financial_outbox(available_at, created_at)
    WHERE processed_at IS NULL;

  CREATE FUNCTION public.reject_rinovyx_financial_evidence_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX financial accounting evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_accounts_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_accounts
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_batches_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_batches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();
  CREATE TRIGGER rinovyx_financial_lines_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_financial_journal_lines
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  CREATE FUNCTION public.validate_rinovyx_financial_journal_batch_balance()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    debit_total numeric;
    credit_total numeric;
    line_count integer;
  BEGIN
    SELECT count(*),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
           COALESCE(sum(amount_minor_units) FILTER (WHERE side = 'credit'), 0)
      INTO line_count, debit_total, credit_total
      FROM public.rinovyx_financial_journal_lines
     WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.batch_id
       AND currency_code = NEW.currency_code;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Financial journal batch must contain balanced debit and credit lines in one currency'
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END;
  $function$;

  CREATE CONSTRAINT TRIGGER rinovyx_financial_batch_balanced
    AFTER INSERT ON public.rinovyx_financial_journal_batches
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_journal_batch_balance();

  CREATE FUNCTION public.rinovyx_get_financial_account(
    requested_tenant text,
    requested_code text,
    requested_name text,
    requested_type text,
    requested_normal_balance text,
    requested_currency text
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result_id uuid;
  BEGIN
    INSERT INTO public.rinovyx_financial_accounts(
      tenant_id, account_code, account_name, account_type,
      normal_balance, currency_code
    ) VALUES (
      requested_tenant, requested_code, requested_name, requested_type,
      requested_normal_balance, requested_currency
    ) ON CONFLICT (tenant_id, account_code, currency_code) DO NOTHING;
    SELECT account_id INTO result_id
      FROM public.rinovyx_financial_accounts
     WHERE tenant_id = requested_tenant
       AND account_code = requested_code
       AND currency_code = requested_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unable to resolve RINOVYX accounting account'
        USING ERRCODE = '23514';
    END IF;
    RETURN result_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_financial_batch(
    requested_tenant text,
    requested_order uuid,
    requested_source_event uuid,
    requested_operation text,
    requested_currency text,
    requested_policy_version text,
    debit_code text,
    debit_name text,
    debit_type text,
    credit_code text,
    credit_name text,
    credit_type text,
    requested_amount bigint
  ) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    batch_key uuid;
    debit_account uuid;
    credit_account uuid;
  BEGIN
    IF requested_amount IS NULL OR requested_amount <= 0
       OR requested_currency !~ '^[A-Z]{3}$'
       OR requested_source_event IS NULL THEN
      RAISE EXCEPTION 'Invalid financial journal source or amount'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rinovyx_financial_journal_batches(
      tenant_id, order_id, source_event_id, source_operation,
      currency_code, policy_version
    ) VALUES (
      requested_tenant, requested_order, requested_source_event,
      requested_operation, requested_currency, requested_policy_version
    ) ON CONFLICT (tenant_id, order_id, source_operation) DO NOTHING
    RETURNING batch_id INTO batch_key;

    IF batch_key IS NULL THEN
      RETURN NULL;
    END IF;

    debit_account := public.rinovyx_get_financial_account(
      requested_tenant, debit_code, debit_name, debit_type, 'debit', requested_currency
    );
    credit_account := public.rinovyx_get_financial_account(
      requested_tenant, credit_code, credit_name, credit_type, 'credit', requested_currency
    );

    INSERT INTO public.rinovyx_financial_journal_lines(
      tenant_id, batch_id, account_id, currency_code, side, amount_minor_units
    ) VALUES
      (requested_tenant, batch_key, debit_account, requested_currency, 'debit', requested_amount),
      (requested_tenant, batch_key, credit_account, requested_currency, 'credit', requested_amount);

    RETURN batch_key;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> (
        SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
      ) THEN
        RAISE EXCEPTION 'V1 refund accounting only supports a full deposit refund until partial-return policy is approved'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;
      IF settled THEN
        settlement_batch := public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_deposit_event_accounting
    AFTER INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_post_deposit_ledger_accounting();

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units
    );

    IF settlement_batch IS NULL THEN
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_settle_after_delivery_transition()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.state IN ('buyer_confirmed','auto_confirmed')
       AND OLD.state IS DISTINCT FROM NEW.state THEN
      PERFORM public.rinovyx_try_settle_commission(NEW.tenant_id, NEW.order_id);
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_delivery_commission_settlement
    AFTER UPDATE OF state ON public.rinovyx_delivery_confirmation_workflows
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE FUNCTION public.rinovyx_process_pending_commission_settlements(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    processed integer := 0;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid commission settlement batch size'
        USING ERRCODE = '22023';
    END IF;
    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state IN ('buyer_confirmed','auto_confirmed')
       ORDER BY workflow.updated_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      IF public.rinovyx_try_settle_commission(candidate.tenant_id, candidate.order_id) THEN
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  CREATE FUNCTION public.validate_rinovyx_financial_outbox_transition()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF OLD.processed_at IS NOT NULL
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.attempts < OLD.attempts
       OR (NEW.processed_at IS NULL AND NEW.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'Only monotonic financial outbox delivery metadata may change'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_financial_outbox_controlled_update
    BEFORE UPDATE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_financial_outbox_transition();
  CREATE TRIGGER rinovyx_financial_outbox_no_delete
    BEFORE DELETE ON public.rinovyx_financial_outbox
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_financial_evidence_mutation();

  ALTER TABLE public.rinovyx_financial_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_accounts FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_accounts_tenant_scope
    ON public.rinovyx_financial_accounts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_batches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_batches_tenant_scope
    ON public.rinovyx_financial_journal_batches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_journal_lines ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_journal_lines FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_lines_tenant_scope
    ON public.rinovyx_financial_journal_lines
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_settlement_holds ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_settlement_holds FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_holds_tenant_scope
    ON public.rinovyx_financial_settlement_holds
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_financial_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_financial_outbox FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_financial_outbox_tenant_scope
    ON public.rinovyx_financial_outbox
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox FROM PUBLIC;

  GRANT SELECT ON public.rinovyx_financial_accounts,
    public.rinovyx_financial_journal_batches,
    public.rinovyx_financial_journal_lines,
    public.rinovyx_financial_settlement_holds,
    public.rinovyx_financial_outbox TO infinyx_app;

  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_accounts,
       public.rinovyx_financial_journal_batches,
       public.rinovyx_financial_journal_lines,
       public.rinovyx_financial_settlement_holds
    FROM infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_financial_outbox FROM infinyx_app;
  -- Outbox delivery metadata is not writable by the application role.
  -- A dedicated dispatcher role/function must be introduced with the provider adapter.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_financial_evidence_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_journal_batch_balance() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_get_financial_account(text,text,text,text,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_financial_batch(text,uuid,uuid,text,text,text,text,text,text,text,text,text,bigint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_settle_after_delivery_transition() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_financial_outbox_transition() FROM PUBLIC;

  -- The cross-tenant recovery scan is executable only by a dedicated,
  -- non-login worker identity. Runtime credentials are provisioned separately.
  DO $role$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      CREATE ROLE rinovyx_financial_worker
        NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
  END;
  $role$;
  ALTER ROLE rinovyx_financial_worker
    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    TO rinovyx_financial_worker;

  COMMENT ON TABLE public.rinovyx_financial_journal_batches IS
    'Append-only double-entry accounting batches. A deferred constraint enforces balanced debit/credit totals in one currency.';
  COMMENT ON TABLE public.rinovyx_financial_outbox IS
    'Durable accounting notifications. It does not itself execute a bank transfer or PSP refund.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text,uuid) IS
    'Applies a verified 7% buyer deposit to the seller commission after buyer confirmation or the two-hour no-objection deadline. No 93% seller remainder is held or paid by RINOVYX.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve financial journal and settlement evidence.');
};
