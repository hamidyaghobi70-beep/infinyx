exports.shorthands = undefined;

/**
 * Buyer-owned, marketplace-wide RINOVYX fee-credit wallet foundation.
 * This migration creates accounts and immutable accounting evidence only.
 * Credit grants/redemptions remain unavailable until the governed refund
 * election and checkout capture workflows are implemented and reviewed.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regclass('public.users') IS NULL THEN
      RAISE EXCEPTION 'RINOVYX buyer wallet requires public.users';
    END IF;
    IF to_regclass('public.rinovyx_buyer_wallets') IS NOT NULL
       OR to_regclass('public.rinovyx_buyer_wallet_ledger_entries') IS NOT NULL
       OR to_regclass('public.rinovyx_buyer_wallet_reservations') IS NOT NULL
       OR to_regclass('public.rinovyx_buyer_wallet_reservation_events') IS NOT NULL
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rinovyx_wallet_executor') THEN
      RAISE EXCEPTION 'RINOVYX buyer wallet objects already exist; refusing unknown privileges';
    END IF;
  END;
  $preflight$;

  CREATE ROLE infinyx_rinovyx_wallet_executor
    NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
  GRANT USAGE, CREATE ON SCHEMA public TO infinyx_rinovyx_wallet_executor;

  CREATE TABLE public.rinovyx_buyer_wallets (
    buyer_user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE RESTRICT,
    currency_code varchar(3) NOT NULL DEFAULT 'IRR' CHECK (currency_code = 'IRR'),
    currency_minor_unit_exponent smallint NOT NULL DEFAULT 0 CHECK (currency_minor_unit_exponent = 0),
    status varchar(12) NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','closed')),
    version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );

  CREATE TABLE public.rinovyx_buyer_wallet_ledger_entries (
    entry_id uuid PRIMARY KEY,
    buyer_user_id uuid NOT NULL REFERENCES public.rinovyx_buyer_wallets(buyer_user_id) ON DELETE RESTRICT,
    entry_type varchar(24) NOT NULL CHECK (entry_type IN (
      'credit_granted','credit_redeemed','administrative_credit','administrative_debit'
    )),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code = 'IRR'),
    currency_minor_unit_exponent smallint NOT NULL CHECK (currency_minor_unit_exponent = 0),
    source_type varchar(32) NOT NULL CHECK (source_type IN (
      'platform_fee_refund','wallet_redemption','approved_correction'
    )),
    source_reference varchar(160) NOT NULL CHECK (length(btrim(source_reference)) BETWEEN 1 AND 160),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
    policy_version varchar(64) NOT NULL,
    actor_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_buyer_wallet_entry_identity_unique UNIQUE (buyer_user_id, entry_id),
    CONSTRAINT rinovyx_buyer_wallet_idempotency_unique UNIQUE (buyer_user_id, idempotency_key),
    CONSTRAINT rinovyx_buyer_wallet_grant_source_unique UNIQUE (buyer_user_id, source_type, source_reference, entry_type)
  );

  CREATE TABLE public.rinovyx_buyer_wallet_reservations (
    reservation_id uuid PRIMARY KEY,
    buyer_user_id uuid NOT NULL REFERENCES public.rinovyx_buyer_wallets(buyer_user_id) ON DELETE RESTRICT,
    order_id uuid NOT NULL,
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    fee_quote_minor_units bigint NOT NULL CHECK (fee_quote_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code = 'IRR'),
    currency_minor_unit_exponent smallint NOT NULL CHECK (currency_minor_unit_exponent = 0),
    quote_digest bytea NOT NULL CHECK (octet_length(quote_digest) = 32),
    status varchar(12) NOT NULL CHECK (status IN ('reserved','captured','released')),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    resolved_at timestamptz,
    CHECK (amount_minor_units <= fee_quote_minor_units),
    CHECK ((status = 'reserved' AND resolved_at IS NULL)
        OR (status IN ('captured','released') AND resolved_at IS NOT NULL)),
    UNIQUE (buyer_user_id, idempotency_key),
    UNIQUE (buyer_user_id, reservation_id)
  );

  CREATE TABLE public.rinovyx_buyer_wallet_reservation_events (
    event_id uuid PRIMARY KEY,
    buyer_user_id uuid NOT NULL,
    reservation_id uuid NOT NULL,
    event_type varchar(20) NOT NULL CHECK (event_type IN ('reserved','captured','released')),
    amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (buyer_user_id, reservation_id)
      REFERENCES public.rinovyx_buyer_wallet_reservations(buyer_user_id, reservation_id) ON DELETE RESTRICT,
    UNIQUE (buyer_user_id, idempotency_key),
    UNIQUE (reservation_id, event_type)
  );

  CREATE INDEX rinovyx_buyer_wallet_ledger_history_idx
    ON public.rinovyx_buyer_wallet_ledger_entries(buyer_user_id, created_at DESC, entry_id DESC);
  CREATE INDEX rinovyx_buyer_wallet_active_reservations_idx
    ON public.rinovyx_buyer_wallet_reservations(buyer_user_id, created_at)
    WHERE status = 'reserved';

  ALTER TABLE public.rinovyx_buyer_wallets ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_buyer_wallets FORCE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_buyer_wallet_ledger_entries ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_buyer_wallet_ledger_entries FORCE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_buyer_wallet_reservations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_buyer_wallet_reservations FORCE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_buyer_wallet_reservation_events ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_buyer_wallet_reservation_events FORCE ROW LEVEL SECURITY;

  CREATE POLICY rinovyx_buyer_wallet_owner_scope ON public.rinovyx_buyer_wallets
    USING (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''))
    WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''));
  CREATE POLICY rinovyx_buyer_wallet_ledger_owner_scope ON public.rinovyx_buyer_wallet_ledger_entries
    USING (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''))
    WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''));
  CREATE POLICY rinovyx_buyer_wallet_reservation_owner_scope ON public.rinovyx_buyer_wallet_reservations
    USING (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''))
    WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''));
  CREATE POLICY rinovyx_buyer_wallet_reservation_event_owner_scope ON public.rinovyx_buyer_wallet_reservation_events
    USING (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''))
    WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''));

  REVOKE ALL ON public.rinovyx_buyer_wallets,
    public.rinovyx_buyer_wallet_ledger_entries,
    public.rinovyx_buyer_wallet_reservations,
    public.rinovyx_buyer_wallet_reservation_events FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_buyer_wallets TO infinyx_rinovyx_wallet_executor;\n  GRANT SELECT ON public.rinovyx_buyer_wallets,
    public.rinovyx_buyer_wallet_ledger_entries,
    public.rinovyx_buyer_wallet_reservations,
    public.rinovyx_buyer_wallet_reservation_events TO infinyx_rinovyx_wallet_executor;

  CREATE FUNCTION public.reject_rinovyx_buyer_wallet_mutation()
  RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX buyer wallet financial evidence is append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_buyer_wallet_ledger_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_wallet_ledger_entries
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_buyer_wallet_mutation();
  CREATE TRIGGER rinovyx_buyer_wallet_reservation_events_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_wallet_reservation_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_buyer_wallet_mutation();

  CREATE FUNCTION public.ensure_rinovyx_buyer_wallet()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  BEGIN
    INSERT INTO public.rinovyx_buyer_wallets (buyer_user_id)
    VALUES (NEW.id)
    ON CONFLICT (buyer_user_id) DO NOTHING;
    RETURN NEW;
  END;
  $function$;
  ALTER FUNCTION public.ensure_rinovyx_buyer_wallet() OWNER TO infinyx_rinovyx_wallet_executor;
  CREATE TRIGGER users_create_rinovyx_buyer_wallet
    AFTER INSERT ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.ensure_rinovyx_buyer_wallet();

  INSERT INTO public.rinovyx_buyer_wallets (buyer_user_id)
  SELECT id FROM public.users
  ON CONFLICT (buyer_user_id) DO NOTHING;

  CREATE FUNCTION public.rinovyx_get_buyer_wallet_summary()
  RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE actor uuid; wallet_row record; granted bigint; redeemed bigint; reserved bigint;
  BEGIN
    BEGIN actor := NULLIF(current_setting('app.user_id', true), '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Authenticated buyer context required' USING ERRCODE = '42501';
    END;
    IF actor IS NULL THEN
      RAISE EXCEPTION 'Authenticated buyer context required' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO wallet_row FROM public.rinovyx_buyer_wallets WHERE buyer_user_id = actor;
    IF NOT FOUND THEN
      INSERT INTO public.rinovyx_buyer_wallets (buyer_user_id) VALUES (actor)
      ON CONFLICT (buyer_user_id) DO NOTHING;
      SELECT * INTO wallet_row FROM public.rinovyx_buyer_wallets WHERE buyer_user_id = actor;
    END IF;
    SELECT COALESCE(sum(amount_minor_units), 0) INTO granted
      FROM public.rinovyx_buyer_wallet_ledger_entries
     WHERE buyer_user_id = actor AND entry_type IN ('credit_granted','administrative_credit');
    SELECT COALESCE(sum(amount_minor_units), 0) INTO redeemed
      FROM public.rinovyx_buyer_wallet_ledger_entries
     WHERE buyer_user_id = actor AND entry_type IN ('credit_redeemed','administrative_debit');
    SELECT COALESCE(sum(amount_minor_units), 0) INTO reserved
      FROM public.rinovyx_buyer_wallet_reservations
     WHERE buyer_user_id = actor AND status = 'reserved';
    RETURN jsonb_build_object(
      'currencyCode', wallet_row.currency_code,
      'currencyMinorUnitExponent', wallet_row.currency_minor_unit_exponent,
      'status', wallet_row.status,
      'totalGrantedMinorUnits', granted::text,
      'totalRedeemedMinorUnits', redeemed::text,
      'reservedMinorUnits', reserved::text,
      'availableMinorUnits', (granted - redeemed - reserved)::text,
      'walletVersion', wallet_row.version,
      'createdAt', wallet_row.created_at
    );
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_list_buyer_wallet_entries(requested_limit integer DEFAULT 50)
  RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE actor uuid;
  BEGIN
    BEGIN actor := NULLIF(current_setting('app.user_id', true), '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Authenticated buyer context required' USING ERRCODE = '42501';
    END;
    IF actor IS NULL THEN
      RAISE EXCEPTION 'Authenticated buyer context required' USING ERRCODE = '42501';
    END IF;
    IF requested_limit IS NULL OR requested_limit < 1 OR requested_limit > 100 THEN
      RAISE EXCEPTION 'Invalid wallet history limit' USING ERRCODE = '22023';
    END IF;
    RETURN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'entryId', entry_id,
        'type', entry_type,
        'amountMinorUnits', amount_minor_units::text,
        'currencyCode', currency_code,
        'sourceType', source_type,
        'sourceReference', source_reference,
        'createdAt', created_at
      ) ORDER BY created_at DESC, entry_id DESC)
      FROM (
        SELECT entry_id, entry_type, amount_minor_units, currency_code,
               source_type, source_reference, created_at
          FROM public.rinovyx_buyer_wallet_ledger_entries
         WHERE buyer_user_id = actor
         ORDER BY created_at DESC, entry_id DESC
         LIMIT requested_limit
      ) history
    ), '[]'::jsonb);
  END;
  $function$;

  ALTER FUNCTION public.rinovyx_get_buyer_wallet_summary() OWNER TO infinyx_rinovyx_wallet_executor;
  ALTER FUNCTION public.rinovyx_list_buyer_wallet_entries(integer) OWNER TO infinyx_rinovyx_wallet_executor;
  REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_wallet_executor;
  REVOKE ALL ON FUNCTION public.ensure_rinovyx_buyer_wallet() FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_wallet_summary() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_list_buyer_wallet_entries(integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_wallet_summary() TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.rinovyx_list_buyer_wallet_entries(integer) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_buyer_wallets IS
    'Buyer-owned, marketplace-wide IRR fee-credit account. Not a bank account or seller balance.';
  COMMENT ON TABLE public.rinovyx_buyer_wallet_ledger_entries IS
    'Append-only buyer wallet financial movements; credits must be linked to approved RINOVYX fee remedies.';
  COMMENT ON TABLE public.rinovyx_buyer_wallet_reservations IS
    'Order-bound operational reservations; only the trusted checkout workflow may create or resolve them.';
  COMMENT ON FUNCTION public.rinovyx_get_buyer_wallet_summary() IS
    'Returns only the authenticated app.user_id wallet summary; available balance excludes active reservations.';
`);

exports.down = () => {
  throw new Error('Migration 172 is forward-only to preserve buyer wallet financial evidence.');
};
