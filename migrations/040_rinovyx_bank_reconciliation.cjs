exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      IF to_regclass('public.rinovyx_bank_accounts') IS NOT NULL
         OR to_regclass('public.rinovyx_bank_feed_cursors') IS NOT NULL
         OR to_regclass('public.rinovyx_bank_transactions') IS NOT NULL
         OR to_regclass('public.rinovyx_bank_reconciliation_leases') IS NOT NULL
         OR to_regclass('public.rinovyx_bank_reconciliation_events') IS NOT NULL
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_bank_reconciliation') THEN
        RAISE EXCEPTION 'Bank reconciliation objects already exist; refusing unknown schema';
      END IF;
      IF to_regclass('public.rinovyx_settlement_payment_submissions') IS NULL
         OR to_regclass('public.rinovyx_daily_settlement_statements') IS NULL
         OR to_regclass('public.rinovyx_financial_ledger') IS NULL THEN
        RAISE EXCEPTION 'RINOVYX settlement schema is required before bank reconciliation';
      END IF;
    END;
    $preflight$;

    CREATE ROLE infinyx_bank_reconciliation
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

    CREATE TABLE public.rinovyx_bank_accounts (
      bank_account_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bank_code varchar(32) NOT NULL CHECK (bank_code ~ '^[a-z0-9-]{2,32}$'),
      provider_code varchar(64) NOT NULL CHECK (provider_code = btrim(provider_code) AND length(provider_code) BETWEEN 2 AND 64),
      account_fingerprint varchar(128) NOT NULL UNIQUE
        CHECK (length(account_fingerprint) = 64 AND account_fingerprint ~ '^[a-f0-9]{64}' AND account_fingerprint !~ '[^a-f0-9]'),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      status varchar(16) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'active', 'disabled')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      activated_at timestamptz,
      CHECK ((status = 'active' AND activated_at IS NOT NULL) OR status <> 'active')
    );

    CREATE TABLE public.rinovyx_bank_feed_cursors (
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      cursor_value varchar(2048),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (provider_code, bank_account_id)
    );

    CREATE TABLE public.rinovyx_bank_reconciliation_leases (
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      lease_owner_id uuid,
      lease_expires_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (provider_code, bank_account_id),
      CHECK ((lease_owner_id IS NULL AND lease_expires_at IS NULL)
          OR (lease_owner_id IS NOT NULL AND lease_expires_at IS NOT NULL))
    );

    CREATE TABLE public.rinovyx_bank_transactions (
      bank_transaction_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      external_transaction_id varchar(160) NOT NULL,
      payment_reference varchar(160) NOT NULL,
      amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      occurred_at timestamptz NOT NULL,
      posted_at timestamptz NOT NULL,
      payload_sha256 char(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
      provider_status varchar(16) NOT NULL CHECK (provider_status IN ('posted', 'pending', 'reversed')),
      reconciliation_state varchar(16) NOT NULL DEFAULT 'unmatched'
        CHECK (reconciliation_state IN ('unmatched', 'matched')),
      unmatched_reason varchar(40),
      last_reconciled_at timestamptz,
      tenant_id text REFERENCES public.tenants(id) ON DELETE RESTRICT,
      payment_submission_id uuid REFERENCES public.rinovyx_settlement_payment_submissions(payment_submission_id) ON DELETE RESTRICT,
      received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_bank_transaction_provider_identity_unique
        UNIQUE (provider_code, bank_account_id, external_transaction_id),
      CONSTRAINT rinovyx_bank_transaction_match_shape CHECK (
        (reconciliation_state = 'matched' AND tenant_id IS NOT NULL
          AND payment_submission_id IS NOT NULL AND unmatched_reason IS NULL)
        OR (reconciliation_state = 'unmatched' AND tenant_id IS NULL
          AND payment_submission_id IS NULL)
      ),
      CONSTRAINT rinovyx_bank_transaction_match_payment_unique UNIQUE (payment_submission_id)
    );

    CREATE TABLE public.rinovyx_bank_reconciliation_events (
      event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bank_transaction_id uuid NOT NULL REFERENCES public.rinovyx_bank_transactions(bank_transaction_id) ON DELETE RESTRICT,
      outcome varchar(16) NOT NULL CHECK (outcome IN ('matched', 'unmatched', 'duplicate')),
      reason_code varchar(40),
      database_session_role name NOT NULL,
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );

    CREATE FUNCTION public.guard_rinovyx_bank_evidence_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF TG_TABLE_NAME = 'rinovyx_bank_reconciliation_events' OR TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'RINOVYX bank evidence and reconciliation events are append-only';
      END IF;
      IF OLD.reconciliation_state <> 'unmatched'
         OR NEW.provider_code IS DISTINCT FROM OLD.provider_code
         OR NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id
         OR NEW.external_transaction_id IS DISTINCT FROM OLD.external_transaction_id
         OR NEW.payment_reference IS DISTINCT FROM OLD.payment_reference
         OR NEW.amount_minor_units IS DISTINCT FROM OLD.amount_minor_units
         OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
         OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
         OR NEW.posted_at IS DISTINCT FROM OLD.posted_at
         OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256
         OR NEW.provider_status IS DISTINCT FROM OLD.provider_status
         OR NEW.received_at IS DISTINCT FROM OLD.received_at
         OR (NEW.reconciliation_state = 'matched' AND
             (NEW.tenant_id IS NULL OR NEW.payment_submission_id IS NULL OR NEW.unmatched_reason IS NOT NULL))
         OR (NEW.reconciliation_state = 'unmatched' AND
             (NEW.tenant_id IS NOT NULL OR NEW.payment_submission_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'Invalid RINOVYX bank evidence transition';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_bank_transaction_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_bank_transactions
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_bank_evidence_mutation();
    CREATE TRIGGER rinovyx_bank_event_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_bank_reconciliation_events
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_bank_evidence_mutation();

    ALTER TABLE public.rinovyx_settlement_payment_submissions
      ADD COLUMN verified_by_service_id varchar(64);

    DO $verified_constraint$
    DECLARE item record;
    BEGIN
      FOR item IN
        SELECT conname FROM pg_catalog.pg_constraint
         WHERE conrelid = 'public.rinovyx_settlement_payment_submissions'::regclass
           AND contype = 'c'
           AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%verified_by_user_id IS NOT NULL%'
      LOOP
        EXECUTE format('ALTER TABLE public.rinovyx_settlement_payment_submissions DROP CONSTRAINT %I', item.conname);
      END LOOP;
    END;
    $verified_constraint$;

    ALTER TABLE public.rinovyx_settlement_payment_submissions
      ADD CONSTRAINT rinovyx_payment_verification_actor_shape CHECK (
        state <> 'verified' OR (
          verified_at IS NOT NULL AND (
            (verified_by_user_id IS NOT NULL AND verified_by_service_id IS NULL)
            OR (verified_by_user_id IS NULL AND verified_by_service_id = 'bank-melli-reconciliation')
          )
        )
      );

    CREATE FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(
      p_provider_code text, p_account_fingerprint text, p_lease_owner_id uuid, p_lease_seconds integer
    )
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      target_account_id uuid;
      acquired boolean;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_lease_owner_id IS NULL OR p_lease_seconds IS NULL
         OR p_lease_seconds < 30 OR p_lease_seconds > 900 THEN
        RAISE EXCEPTION 'Invalid bank reconciliation lease request' USING ERRCODE = '22023';
      END IF;
      SELECT bank_account_id INTO target_account_id
        FROM public.rinovyx_bank_accounts
       WHERE provider_code = p_provider_code AND account_fingerprint = p_account_fingerprint
         AND status = 'active';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active bank account binding not found' USING ERRCODE = '42501';
      END IF;
      INSERT INTO public.rinovyx_bank_reconciliation_leases
        (provider_code, bank_account_id, lease_owner_id, lease_expires_at)
      VALUES (p_provider_code, target_account_id, p_lease_owner_id,
              clock_timestamp() + make_interval(secs => p_lease_seconds))
      ON CONFLICT (provider_code, bank_account_id)
      DO UPDATE SET lease_owner_id = EXCLUDED.lease_owner_id,
                    lease_expires_at = EXCLUDED.lease_expires_at,
                    updated_at = clock_timestamp()
        WHERE public.rinovyx_bank_reconciliation_leases.lease_expires_at IS NULL
           OR public.rinovyx_bank_reconciliation_leases.lease_expires_at <= clock_timestamp()
           OR public.rinovyx_bank_reconciliation_leases.lease_owner_id = EXCLUDED.lease_owner_id
      RETURNING true INTO acquired;
      RETURN COALESCE(acquired, false);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_release_bank_reconciliation_lease(
      p_provider_code text, p_account_fingerprint text, p_lease_owner_id uuid
    )
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE released boolean;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      UPDATE public.rinovyx_bank_reconciliation_leases l
         SET lease_owner_id = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
        FROM public.rinovyx_bank_accounts a
       WHERE l.bank_account_id = a.bank_account_id
         AND l.provider_code = p_provider_code AND a.provider_code = p_provider_code
         AND a.account_fingerprint = p_account_fingerprint
         AND l.lease_owner_id = p_lease_owner_id;
      released := FOUND;
      RETURN released;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_get_bank_feed_cursor(p_provider_code text, p_account_fingerprint text)
    RETURNS text LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result text;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      SELECT c.cursor_value INTO result
        FROM public.rinovyx_bank_feed_cursors c
        JOIN public.rinovyx_bank_accounts a ON a.bank_account_id = c.bank_account_id
       WHERE c.provider_code = p_provider_code AND a.account_fingerprint = p_account_fingerprint
         AND a.provider_code = p_provider_code AND a.status = 'active';
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_advance_bank_feed_cursor(
      p_provider_code text, p_account_fingerprint text, p_cursor_value text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target_account_id uuid;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_cursor_value IS NULL OR length(p_cursor_value) NOT BETWEEN 1 AND 2048
         OR p_cursor_value ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Invalid bank feed cursor' USING ERRCODE = '22023';
      END IF;
      SELECT bank_account_id INTO target_account_id
        FROM public.rinovyx_bank_accounts
       WHERE provider_code = p_provider_code AND account_fingerprint = p_account_fingerprint
         AND status = 'active';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active bank account binding not found' USING ERRCODE = '42501';
      END IF;
      INSERT INTO public.rinovyx_bank_feed_cursors(provider_code, bank_account_id, cursor_value)
      VALUES (p_provider_code, target_account_id, p_cursor_value)
      ON CONFLICT (provider_code, bank_account_id)
      DO UPDATE SET cursor_value = EXCLUDED.cursor_value, updated_at = clock_timestamp();
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_reconcile_bank_transaction(
      p_provider_code text, p_account_fingerprint text, p_external_transaction_id text,
      p_payment_reference text, p_amount_minor_units bigint, p_currency_code text,
      p_occurred_at timestamptz, p_posted_at timestamptz, p_payload_sha256 text,
      p_provider_status text
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      account_row record;
      transaction_row record;
      payment_row record;
      candidate_count integer;
      verified_amount numeric;
      new_transaction_id uuid;
      result_kind text;
      result_reason text;
      matched_payment_submission_id uuid;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_provider_code IS NULL OR p_provider_code <> btrim(p_provider_code)
         OR length(p_provider_code) NOT BETWEEN 2 AND 64 OR p_provider_code ~ '[[:cntrl:]]'
         OR p_account_fingerprint IS NULL
         OR p_external_transaction_id IS NULL OR p_external_transaction_id <> btrim(p_external_transaction_id)
         OR length(p_external_transaction_id) NOT BETWEEN 1 AND 160 OR p_external_transaction_id ~ '[[:cntrl:]]'
         OR p_payment_reference IS NULL OR p_payment_reference <> btrim(p_payment_reference)
         OR length(p_payment_reference) NOT BETWEEN 1 AND 160 OR p_payment_reference ~ '[[:cntrl:]]'
         OR p_amount_minor_units IS NULL OR p_amount_minor_units <= 0
         OR p_currency_code IS NULL OR p_currency_code !~ '^[A-Z]{3}$'
         OR p_occurred_at IS NULL OR p_posted_at IS NULL OR p_posted_at < p_occurred_at
         OR p_payload_sha256 IS NULL OR p_payload_sha256 !~ '^[a-f0-9]{64}$'
         OR p_provider_status IS NULL OR p_provider_status NOT IN ('posted', 'pending', 'reversed') THEN
        RAISE EXCEPTION 'Invalid normalized bank transaction' USING ERRCODE = '22023';
      END IF;
      IF p_provider_status <> 'posted' THEN
        RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'provider_transaction_not_final');
      END IF;

      SELECT * INTO account_row
        FROM public.rinovyx_bank_accounts
       WHERE account_fingerprint = p_account_fingerprint
         AND provider_code = p_provider_code AND status = 'active'
       FOR SHARE;
      IF NOT FOUND OR account_row.currency_code <> p_currency_code THEN
        RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'account_or_currency_mismatch');
      END IF;

      INSERT INTO public.rinovyx_bank_transactions
        (provider_code, bank_account_id, external_transaction_id, payment_reference,
         amount_minor_units, currency_code, occurred_at, posted_at, payload_sha256, provider_status)
      VALUES
        (p_provider_code, account_row.bank_account_id, p_external_transaction_id, p_payment_reference,
         p_amount_minor_units, p_currency_code, p_occurred_at, p_posted_at, p_payload_sha256, p_provider_status)
      ON CONFLICT (provider_code, bank_account_id, external_transaction_id) DO NOTHING
      RETURNING bank_transaction_id INTO new_transaction_id;

      IF new_transaction_id IS NULL THEN
        SELECT bank_transaction_id, reconciliation_state, payload_sha256
          INTO transaction_row
          FROM public.rinovyx_bank_transactions
         WHERE provider_code = p_provider_code AND bank_account_id = account_row.bank_account_id
           AND external_transaction_id = p_external_transaction_id
         FOR UPDATE;
        IF transaction_row.reconciliation_state = 'matched' THEN
          INSERT INTO public.rinovyx_bank_reconciliation_events
            (bank_transaction_id, outcome, reason_code, database_session_role)
          VALUES (transaction_row.bank_transaction_id, 'duplicate', 'provider_transaction_replayed', session_user);
          RETURN jsonb_build_object('kind', 'duplicate', 'bankTransactionId', transaction_row.bank_transaction_id);
        END IF;
        IF transaction_row.payload_sha256 <> p_payload_sha256 THEN
          INSERT INTO public.rinovyx_bank_reconciliation_events
            (bank_transaction_id, outcome, reason_code, database_session_role)
          VALUES (transaction_row.bank_transaction_id, 'unmatched', 'provider_payload_changed', session_user);
          RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'provider_payload_changed',
                                    'bankTransactionId', transaction_row.bank_transaction_id);
        END IF;
        new_transaction_id := transaction_row.bank_transaction_id;
      END IF;

      SELECT count(*) INTO candidate_count
        FROM public.rinovyx_settlement_payment_submissions p
        JOIN public.rinovyx_daily_settlement_statements s
          ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
       WHERE p.payment_reference = p_payment_reference
         AND p.state = 'submitted' AND s.state = 'closed';

      IF candidate_count = 0 THEN
        result_reason := 'no_eligible_payment_reference';
      ELSIF candidate_count > 1 THEN
        result_reason := 'ambiguous_payment_reference';
      ELSE
        SELECT p.tenant_id, s.settlement_date INTO payment_row
          FROM public.rinovyx_settlement_payment_submissions p
          JOIN public.rinovyx_daily_settlement_statements s
            ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
         WHERE p.payment_reference = p_payment_reference
           AND p.state = 'submitted' AND s.state = 'closed';

        PERFORM pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtextextended(
            'rinovyx-settlement:' || payment_row.tenant_id || ':' || payment_row.settlement_date::text, 0
          )
        );

        SELECT p.payment_submission_id, p.tenant_id, p.statement_id, p.amount_minor_units,
               p.currency_code, p.state AS payment_state, s.state AS statement_state,
               s.currency_code AS statement_currency_code, s.amount_due_minor_units,
               s.disputed_amount_minor_units, s.settlement_date
          INTO payment_row
          FROM public.rinovyx_settlement_payment_submissions p
          JOIN public.rinovyx_daily_settlement_statements s
            ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
         WHERE p.payment_reference = p_payment_reference
           AND p.state = 'submitted' AND s.state = 'closed'
         FOR UPDATE OF p, s;

        IF NOT FOUND THEN
          result_reason := 'payment_no_longer_eligible';
        ELSE
          SELECT COALESCE(SUM(v.amount_minor_units), 0) INTO verified_amount
            FROM public.rinovyx_settlement_payment_submissions v
           WHERE v.tenant_id = payment_row.tenant_id
             AND v.statement_id = payment_row.statement_id AND v.state = 'verified';

          IF payment_row.currency_code <> p_currency_code
             OR payment_row.statement_currency_code <> p_currency_code
             OR payment_row.amount_minor_units::numeric <> p_amount_minor_units::numeric
             OR p_amount_minor_units::numeric <>
                (payment_row.amount_due_minor_units::numeric
                 - payment_row.disputed_amount_minor_units::numeric - verified_amount) THEN
            result_reason := 'amount_or_currency_mismatch';
          ELSE
            UPDATE public.rinovyx_settlement_payment_submissions
               SET state = 'verified', verified_by_user_id = NULL,
                   verified_by_service_id = 'bank-melli-reconciliation',
                   verified_at = clock_timestamp()
             WHERE payment_submission_id = payment_row.payment_submission_id
               AND tenant_id = payment_row.tenant_id AND state = 'submitted';

            UPDATE public.rinovyx_daily_settlement_statements s
               SET state = CASE
                     WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                       SELECT COALESCE(SUM(v.amount_minor_units), 0)
                         FROM public.rinovyx_settlement_payment_submissions v
                        WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                          AND v.state = 'verified'
                     ) THEN 'settled' ELSE 'closed' END,
                   settled_at = CASE
                     WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                       SELECT COALESCE(SUM(v.amount_minor_units), 0)
                         FROM public.rinovyx_settlement_payment_submissions v
                        WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                          AND v.state = 'verified'
                     ) THEN clock_timestamp() ELSE NULL END,
                   updated_at = clock_timestamp()
             WHERE s.tenant_id = payment_row.tenant_id
               AND s.statement_id = payment_row.statement_id AND s.state = 'closed';

            INSERT INTO public.rinovyx_financial_ledger
              (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
               amount_minor_units, idempotency_key, metadata)
            VALUES
              (gen_random_uuid(), payment_row.tenant_id, 'settlement_verified',
               payment_row.statement_id, p_currency_code, -p_amount_minor_units,
               'bank-settlement-verified:' || new_transaction_id::text,
               jsonb_build_object('bankTransactionId', new_transaction_id::text,
                                  'providerCode', p_provider_code,
                                  'paymentSubmissionId', payment_row.payment_submission_id::text,
                                  'verificationMethod', 'bank_api'));

            UPDATE public.rinovyx_bank_transactions
               SET reconciliation_state = 'matched', unmatched_reason = NULL,
                   tenant_id = payment_row.tenant_id,
                   payment_submission_id = payment_row.payment_submission_id
             WHERE bank_transaction_id = new_transaction_id;
            matched_payment_submission_id := payment_row.payment_submission_id;
            result_kind := 'matched';
          END IF;
        END IF;
      END IF;

      IF result_kind IS DISTINCT FROM 'matched' THEN
        UPDATE public.rinovyx_bank_transactions
           SET unmatched_reason = COALESCE(result_reason, 'unmatched'),
               last_reconciled_at = clock_timestamp()
         WHERE bank_transaction_id = new_transaction_id;
        result_kind := 'unmatched';
      END IF;

      INSERT INTO public.rinovyx_bank_reconciliation_events
        (bank_transaction_id, outcome, reason_code, database_session_role)
      VALUES (new_transaction_id, result_kind, result_reason, session_user);

      RETURN jsonb_build_object('kind', result_kind, 'reason', result_reason,
                                'bankTransactionId', new_transaction_id,
                                'paymentSubmissionId', matched_payment_submission_id);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(p_limit integer DEFAULT 100)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      item record;
      outcome jsonb;
      results jsonb := '[]'::jsonb;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
        RAISE EXCEPTION 'Invalid bank reconciliation batch size' USING ERRCODE = '22023';
      END IF;
      FOR item IN
        SELECT t.provider_code, a.account_fingerprint, t.external_transaction_id,
               t.payment_reference, t.amount_minor_units, t.currency_code,
               t.occurred_at, t.posted_at, t.payload_sha256, t.provider_status
          FROM public.rinovyx_bank_transactions t
          JOIN public.rinovyx_bank_accounts a ON a.bank_account_id = t.bank_account_id
         WHERE t.reconciliation_state = 'unmatched'
           AND t.provider_status = 'posted'
           AND a.status = 'active'
           AND EXISTS (
             SELECT 1
               FROM public.rinovyx_settlement_payment_submissions p
               JOIN public.rinovyx_daily_settlement_statements s
                 ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
              WHERE p.payment_reference = t.payment_reference
                AND (t.last_reconciled_at IS NULL
                     OR p.submitted_at > t.last_reconciled_at
                     OR s.updated_at > t.last_reconciled_at)
           )
         ORDER BY t.received_at, t.bank_transaction_id
         LIMIT p_limit
         FOR UPDATE OF t SKIP LOCKED
      LOOP
        outcome := public.rinovyx_reconcile_bank_transaction(
          item.provider_code, item.account_fingerprint, item.external_transaction_id,
          item.payment_reference, item.amount_minor_units, item.currency_code,
          item.occurred_at, item.posted_at, item.payload_sha256, item.provider_status
        );
        results := results || jsonb_build_array(outcome);
      END LOOP;
      RETURN jsonb_build_object('processed', jsonb_array_length(results), 'results', results);
    END;
    $function$;

    GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_release_bank_reconciliation_lease(text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_get_bank_feed_cursor(text, text)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_advance_bank_feed_cursor(text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;

    GRANT SELECT, INSERT, UPDATE ON public.rinovyx_bank_accounts,
      public.rinovyx_bank_feed_cursors, public.rinovyx_bank_reconciliation_leases,
      public.rinovyx_bank_transactions,
      public.rinovyx_bank_reconciliation_events TO infinyx_platform_finance_executor;
    GRANT SELECT ON public.rinovyx_settlement_payment_submissions,
      public.rinovyx_daily_settlement_statements TO infinyx_platform_finance_executor;
    GRANT UPDATE (state, verified_by_user_id, verified_by_service_id, verified_at)
      ON public.rinovyx_settlement_payment_submissions TO infinyx_platform_finance_executor;
    GRANT UPDATE (state, settled_at, updated_at)
      ON public.rinovyx_daily_settlement_statements TO infinyx_platform_finance_executor;
    GRANT INSERT (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
      amount_minor_units, idempotency_key, metadata)
      ON public.rinovyx_financial_ledger TO infinyx_platform_finance_executor;

    GRANT EXECUTE ON FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer),
      public.rinovyx_release_bank_reconciliation_lease(text, text, uuid)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_bank_feed_cursor(text, text)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_advance_bank_feed_cursor(text, text, text)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      TO infinyx_bank_reconciliation;

    REVOKE ALL ON public.rinovyx_bank_accounts, public.rinovyx_bank_feed_cursors,
      public.rinovyx_bank_reconciliation_leases, public.rinovyx_bank_transactions, public.rinovyx_bank_reconciliation_events FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer),
      public.rinovyx_release_bank_reconciliation_lease(text, text, uuid),
      public.rinovyx_get_bank_feed_cursor(text, text),
      public.rinovyx_advance_bank_feed_cursor(text, text, text) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid),
      public.platform_reject_payment(uuid, uuid, text) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      FROM PUBLIC, infinyx_app;
    GRANT USAGE ON SCHEMA public TO infinyx_bank_reconciliation;
    REVOKE DELETE ON public.rinovyx_bank_transactions,
      public.rinovyx_bank_reconciliation_events FROM infinyx_platform_finance_executor;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 040 is forward-only: rolling back would remove bank transaction evidence, reconciliation history and service verification records.'
  );
};
),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      status varchar(16) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'active', 'disabled')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      activated_at timestamptz,
      CHECK ((status = 'active' AND activated_at IS NOT NULL) OR status <> 'active')
    );

    CREATE TABLE public.rinovyx_bank_feed_cursors (
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      cursor_value varchar(2048),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (provider_code, bank_account_id)
    );

    CREATE TABLE public.rinovyx_bank_reconciliation_leases (
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      lease_owner_id uuid,
      lease_expires_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (provider_code, bank_account_id),
      CHECK ((lease_owner_id IS NULL AND lease_expires_at IS NULL)
          OR (lease_owner_id IS NOT NULL AND lease_expires_at IS NOT NULL))
    );

    CREATE TABLE public.rinovyx_bank_transactions (
      bank_transaction_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      external_transaction_id varchar(160) NOT NULL,
      payment_reference varchar(160) NOT NULL,
      amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      occurred_at timestamptz NOT NULL,
      posted_at timestamptz NOT NULL,
      payload_sha256 char(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
      provider_status varchar(16) NOT NULL CHECK (provider_status IN ('posted', 'pending', 'reversed')),
      reconciliation_state varchar(16) NOT NULL DEFAULT 'unmatched'
        CHECK (reconciliation_state IN ('unmatched', 'matched')),
      unmatched_reason varchar(40),
      last_reconciled_at timestamptz,
      tenant_id text REFERENCES public.tenants(id) ON DELETE RESTRICT,
      payment_submission_id uuid REFERENCES public.rinovyx_settlement_payment_submissions(payment_submission_id) ON DELETE RESTRICT,
      received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_bank_transaction_provider_identity_unique
        UNIQUE (provider_code, bank_account_id, external_transaction_id),
      CONSTRAINT rinovyx_bank_transaction_match_shape CHECK (
        (reconciliation_state = 'matched' AND tenant_id IS NOT NULL
          AND payment_submission_id IS NOT NULL AND unmatched_reason IS NULL)
        OR (reconciliation_state = 'unmatched' AND tenant_id IS NULL
          AND payment_submission_id IS NULL)
      ),
      CONSTRAINT rinovyx_bank_transaction_match_payment_unique UNIQUE (payment_submission_id)
    );

    CREATE TABLE public.rinovyx_bank_reconciliation_events (
      event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bank_transaction_id uuid NOT NULL REFERENCES public.rinovyx_bank_transactions(bank_transaction_id) ON DELETE RESTRICT,
      outcome varchar(16) NOT NULL CHECK (outcome IN ('matched', 'unmatched', 'duplicate')),
      reason_code varchar(40),
      database_session_role name NOT NULL,
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );

    CREATE FUNCTION public.guard_rinovyx_bank_evidence_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF TG_TABLE_NAME = 'rinovyx_bank_reconciliation_events' OR TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'RINOVYX bank evidence and reconciliation events are append-only';
      END IF;
      IF OLD.reconciliation_state <> 'unmatched'
         OR NEW.provider_code IS DISTINCT FROM OLD.provider_code
         OR NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id
         OR NEW.external_transaction_id IS DISTINCT FROM OLD.external_transaction_id
         OR NEW.payment_reference IS DISTINCT FROM OLD.payment_reference
         OR NEW.amount_minor_units IS DISTINCT FROM OLD.amount_minor_units
         OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
         OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
         OR NEW.posted_at IS DISTINCT FROM OLD.posted_at
         OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256
         OR NEW.provider_status IS DISTINCT FROM OLD.provider_status
         OR NEW.received_at IS DISTINCT FROM OLD.received_at
         OR (NEW.reconciliation_state = 'matched' AND
             (NEW.tenant_id IS NULL OR NEW.payment_submission_id IS NULL OR NEW.unmatched_reason IS NOT NULL))
         OR (NEW.reconciliation_state = 'unmatched' AND
             (NEW.tenant_id IS NOT NULL OR NEW.payment_submission_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'Invalid RINOVYX bank evidence transition';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_bank_transaction_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_bank_transactions
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_bank_evidence_mutation();
    CREATE TRIGGER rinovyx_bank_event_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_bank_reconciliation_events
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_bank_evidence_mutation();

    ALTER TABLE public.rinovyx_settlement_payment_submissions
      ADD COLUMN verified_by_service_id varchar(64);

    DO $verified_constraint$
    DECLARE item record;
    BEGIN
      FOR item IN
        SELECT conname FROM pg_catalog.pg_constraint
         WHERE conrelid = 'public.rinovyx_settlement_payment_submissions'::regclass
           AND contype = 'c'
           AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%verified_by_user_id IS NOT NULL%'
      LOOP
        EXECUTE format('ALTER TABLE public.rinovyx_settlement_payment_submissions DROP CONSTRAINT %I', item.conname);
      END LOOP;
    END;
    $verified_constraint$;

    ALTER TABLE public.rinovyx_settlement_payment_submissions
      ADD CONSTRAINT rinovyx_payment_verification_actor_shape CHECK (
        state <> 'verified' OR (
          verified_at IS NOT NULL AND (
            (verified_by_user_id IS NOT NULL AND verified_by_service_id IS NULL)
            OR (verified_by_user_id IS NULL AND verified_by_service_id = 'bank-melli-reconciliation')
          )
        )
      );

    CREATE FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(
      p_provider_code text, p_account_fingerprint text, p_lease_owner_id uuid, p_lease_seconds integer
    )
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      target_account_id uuid;
      acquired boolean;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_lease_owner_id IS NULL OR p_lease_seconds IS NULL
         OR p_lease_seconds < 30 OR p_lease_seconds > 900 THEN
        RAISE EXCEPTION 'Invalid bank reconciliation lease request' USING ERRCODE = '22023';
      END IF;
      SELECT bank_account_id INTO target_account_id
        FROM public.rinovyx_bank_accounts
       WHERE provider_code = p_provider_code AND account_fingerprint = p_account_fingerprint
         AND status = 'active';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active bank account binding not found' USING ERRCODE = '42501';
      END IF;
      INSERT INTO public.rinovyx_bank_reconciliation_leases
        (provider_code, bank_account_id, lease_owner_id, lease_expires_at)
      VALUES (p_provider_code, target_account_id, p_lease_owner_id,
              clock_timestamp() + make_interval(secs => p_lease_seconds))
      ON CONFLICT (provider_code, bank_account_id)
      DO UPDATE SET lease_owner_id = EXCLUDED.lease_owner_id,
                    lease_expires_at = EXCLUDED.lease_expires_at,
                    updated_at = clock_timestamp()
        WHERE public.rinovyx_bank_reconciliation_leases.lease_expires_at IS NULL
           OR public.rinovyx_bank_reconciliation_leases.lease_expires_at <= clock_timestamp()
           OR public.rinovyx_bank_reconciliation_leases.lease_owner_id = EXCLUDED.lease_owner_id
      RETURNING true INTO acquired;
      RETURN COALESCE(acquired, false);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_release_bank_reconciliation_lease(
      p_provider_code text, p_account_fingerprint text, p_lease_owner_id uuid
    )
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE released boolean;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      UPDATE public.rinovyx_bank_reconciliation_leases l
         SET lease_owner_id = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
        FROM public.rinovyx_bank_accounts a
       WHERE l.bank_account_id = a.bank_account_id
         AND l.provider_code = p_provider_code AND a.provider_code = p_provider_code
         AND a.account_fingerprint = p_account_fingerprint
         AND l.lease_owner_id = p_lease_owner_id;
      released := FOUND;
      RETURN released;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_get_bank_feed_cursor(p_provider_code text, p_account_fingerprint text)
    RETURNS text LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result text;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      SELECT c.cursor_value INTO result
        FROM public.rinovyx_bank_feed_cursors c
        JOIN public.rinovyx_bank_accounts a ON a.bank_account_id = c.bank_account_id
       WHERE c.provider_code = p_provider_code AND a.account_fingerprint = p_account_fingerprint
         AND a.provider_code = p_provider_code AND a.status = 'active';
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_advance_bank_feed_cursor(
      p_provider_code text, p_account_fingerprint text, p_cursor_value text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target_account_id uuid;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_cursor_value IS NULL OR length(p_cursor_value) NOT BETWEEN 1 AND 2048
         OR p_cursor_value ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Invalid bank feed cursor' USING ERRCODE = '22023';
      END IF;
      SELECT bank_account_id INTO target_account_id
        FROM public.rinovyx_bank_accounts
       WHERE provider_code = p_provider_code AND account_fingerprint = p_account_fingerprint
         AND status = 'active';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active bank account binding not found' USING ERRCODE = '42501';
      END IF;
      INSERT INTO public.rinovyx_bank_feed_cursors(provider_code, bank_account_id, cursor_value)
      VALUES (p_provider_code, target_account_id, p_cursor_value)
      ON CONFLICT (provider_code, bank_account_id)
      DO UPDATE SET cursor_value = EXCLUDED.cursor_value, updated_at = clock_timestamp();
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_reconcile_bank_transaction(
      p_provider_code text, p_account_fingerprint text, p_external_transaction_id text,
      p_payment_reference text, p_amount_minor_units bigint, p_currency_code text,
      p_occurred_at timestamptz, p_posted_at timestamptz, p_payload_sha256 text,
      p_provider_status text
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      account_row record;
      transaction_row record;
      payment_row record;
      candidate_count integer;
      verified_amount numeric;
      new_transaction_id uuid;
      result_kind text;
      result_reason text;
      matched_payment_submission_id uuid;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_provider_code IS NULL OR p_provider_code <> btrim(p_provider_code)
         OR length(p_provider_code) NOT BETWEEN 2 AND 64 OR p_provider_code ~ '[[:cntrl:]]'
         OR p_account_fingerprint IS NULL
         OR p_external_transaction_id IS NULL OR p_external_transaction_id <> btrim(p_external_transaction_id)
         OR length(p_external_transaction_id) NOT BETWEEN 1 AND 160 OR p_external_transaction_id ~ '[[:cntrl:]]'
         OR p_payment_reference IS NULL OR p_payment_reference <> btrim(p_payment_reference)
         OR length(p_payment_reference) NOT BETWEEN 1 AND 160 OR p_payment_reference ~ '[[:cntrl:]]'
         OR p_amount_minor_units IS NULL OR p_amount_minor_units <= 0
         OR p_currency_code IS NULL OR p_currency_code !~ '^[A-Z]{3}$'
         OR p_occurred_at IS NULL OR p_posted_at IS NULL OR p_posted_at < p_occurred_at
         OR p_payload_sha256 IS NULL OR p_payload_sha256 !~ '^[a-f0-9]{64}$'
         OR p_provider_status IS NULL OR p_provider_status NOT IN ('posted', 'pending', 'reversed') THEN
        RAISE EXCEPTION 'Invalid normalized bank transaction' USING ERRCODE = '22023';
      END IF;
      IF p_provider_status <> 'posted' THEN
        RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'provider_transaction_not_final');
      END IF;

      SELECT * INTO account_row
        FROM public.rinovyx_bank_accounts
       WHERE account_fingerprint = p_account_fingerprint
         AND provider_code = p_provider_code AND status = 'active'
       FOR SHARE;
      IF NOT FOUND OR account_row.currency_code <> p_currency_code THEN
        RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'account_or_currency_mismatch');
      END IF;

      INSERT INTO public.rinovyx_bank_transactions
        (provider_code, bank_account_id, external_transaction_id, payment_reference,
         amount_minor_units, currency_code, occurred_at, posted_at, payload_sha256, provider_status)
      VALUES
        (p_provider_code, account_row.bank_account_id, p_external_transaction_id, p_payment_reference,
         p_amount_minor_units, p_currency_code, p_occurred_at, p_posted_at, p_payload_sha256, p_provider_status)
      ON CONFLICT (provider_code, bank_account_id, external_transaction_id) DO NOTHING
      RETURNING bank_transaction_id INTO new_transaction_id;

      IF new_transaction_id IS NULL THEN
        SELECT bank_transaction_id, reconciliation_state, payload_sha256
          INTO transaction_row
          FROM public.rinovyx_bank_transactions
         WHERE provider_code = p_provider_code AND bank_account_id = account_row.bank_account_id
           AND external_transaction_id = p_external_transaction_id
         FOR UPDATE;
        IF transaction_row.reconciliation_state = 'matched' THEN
          INSERT INTO public.rinovyx_bank_reconciliation_events
            (bank_transaction_id, outcome, reason_code, database_session_role)
          VALUES (transaction_row.bank_transaction_id, 'duplicate', 'provider_transaction_replayed', session_user);
          RETURN jsonb_build_object('kind', 'duplicate', 'bankTransactionId', transaction_row.bank_transaction_id);
        END IF;
        IF transaction_row.payload_sha256 <> p_payload_sha256 THEN
          INSERT INTO public.rinovyx_bank_reconciliation_events
            (bank_transaction_id, outcome, reason_code, database_session_role)
          VALUES (transaction_row.bank_transaction_id, 'unmatched', 'provider_payload_changed', session_user);
          RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'provider_payload_changed',
                                    'bankTransactionId', transaction_row.bank_transaction_id);
        END IF;
        new_transaction_id := transaction_row.bank_transaction_id;
      END IF;

      SELECT count(*) INTO candidate_count
        FROM public.rinovyx_settlement_payment_submissions p
        JOIN public.rinovyx_daily_settlement_statements s
          ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
       WHERE p.payment_reference = p_payment_reference
         AND p.state = 'submitted' AND s.state = 'closed';

      IF candidate_count = 0 THEN
        result_reason := 'no_eligible_payment_reference';
      ELSIF candidate_count > 1 THEN
        result_reason := 'ambiguous_payment_reference';
      ELSE
        SELECT p.tenant_id, s.settlement_date INTO payment_row
          FROM public.rinovyx_settlement_payment_submissions p
          JOIN public.rinovyx_daily_settlement_statements s
            ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
         WHERE p.payment_reference = p_payment_reference
           AND p.state = 'submitted' AND s.state = 'closed';

        PERFORM pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtextextended(
            'rinovyx-settlement:' || payment_row.tenant_id || ':' || payment_row.settlement_date::text, 0
          )
        );

        SELECT p.payment_submission_id, p.tenant_id, p.statement_id, p.amount_minor_units,
               p.currency_code, p.state AS payment_state, s.state AS statement_state,
               s.currency_code AS statement_currency_code, s.amount_due_minor_units,
               s.disputed_amount_minor_units, s.settlement_date
          INTO payment_row
          FROM public.rinovyx_settlement_payment_submissions p
          JOIN public.rinovyx_daily_settlement_statements s
            ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
         WHERE p.payment_reference = p_payment_reference
           AND p.state = 'submitted' AND s.state = 'closed'
         FOR UPDATE OF p, s;

        IF NOT FOUND THEN
          result_reason := 'payment_no_longer_eligible';
        ELSE
          SELECT COALESCE(SUM(v.amount_minor_units), 0) INTO verified_amount
            FROM public.rinovyx_settlement_payment_submissions v
           WHERE v.tenant_id = payment_row.tenant_id
             AND v.statement_id = payment_row.statement_id AND v.state = 'verified';

          IF payment_row.currency_code <> p_currency_code
             OR payment_row.statement_currency_code <> p_currency_code
             OR payment_row.amount_minor_units::numeric <> p_amount_minor_units::numeric
             OR p_amount_minor_units::numeric <>
                (payment_row.amount_due_minor_units::numeric
                 - payment_row.disputed_amount_minor_units::numeric - verified_amount) THEN
            result_reason := 'amount_or_currency_mismatch';
          ELSE
            UPDATE public.rinovyx_settlement_payment_submissions
               SET state = 'verified', verified_by_user_id = NULL,
                   verified_by_service_id = 'bank-melli-reconciliation',
                   verified_at = clock_timestamp()
             WHERE payment_submission_id = payment_row.payment_submission_id
               AND tenant_id = payment_row.tenant_id AND state = 'submitted';

            UPDATE public.rinovyx_daily_settlement_statements s
               SET state = CASE
                     WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                       SELECT COALESCE(SUM(v.amount_minor_units), 0)
                         FROM public.rinovyx_settlement_payment_submissions v
                        WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                          AND v.state = 'verified'
                     ) THEN 'settled' ELSE 'closed' END,
                   settled_at = CASE
                     WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                       SELECT COALESCE(SUM(v.amount_minor_units), 0)
                         FROM public.rinovyx_settlement_payment_submissions v
                        WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                          AND v.state = 'verified'
                     ) THEN clock_timestamp() ELSE NULL END,
                   updated_at = clock_timestamp()
             WHERE s.tenant_id = payment_row.tenant_id
               AND s.statement_id = payment_row.statement_id AND s.state = 'closed';

            INSERT INTO public.rinovyx_financial_ledger
              (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
               amount_minor_units, idempotency_key, metadata)
            VALUES
              (gen_random_uuid(), payment_row.tenant_id, 'settlement_verified',
               payment_row.statement_id, p_currency_code, -p_amount_minor_units,
               'bank-settlement-verified:' || new_transaction_id::text,
               jsonb_build_object('bankTransactionId', new_transaction_id::text,
                                  'providerCode', p_provider_code,
                                  'paymentSubmissionId', payment_row.payment_submission_id::text,
                                  'verificationMethod', 'bank_api'));

            UPDATE public.rinovyx_bank_transactions
               SET reconciliation_state = 'matched', unmatched_reason = NULL,
                   tenant_id = payment_row.tenant_id,
                   payment_submission_id = payment_row.payment_submission_id
             WHERE bank_transaction_id = new_transaction_id;
            matched_payment_submission_id := payment_row.payment_submission_id;
            result_kind := 'matched';
          END IF;
        END IF;
      END IF;

      IF result_kind IS DISTINCT FROM 'matched' THEN
        UPDATE public.rinovyx_bank_transactions
           SET unmatched_reason = COALESCE(result_reason, 'unmatched'),
               last_reconciled_at = clock_timestamp()
         WHERE bank_transaction_id = new_transaction_id;
        result_kind := 'unmatched';
      END IF;

      INSERT INTO public.rinovyx_bank_reconciliation_events
        (bank_transaction_id, outcome, reason_code, database_session_role)
      VALUES (new_transaction_id, result_kind, result_reason, session_user);

      RETURN jsonb_build_object('kind', result_kind, 'reason', result_reason,
                                'bankTransactionId', new_transaction_id,
                                'paymentSubmissionId', matched_payment_submission_id);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(p_limit integer DEFAULT 100)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      item record;
      outcome jsonb;
      results jsonb := '[]'::jsonb;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
        RAISE EXCEPTION 'Invalid bank reconciliation batch size' USING ERRCODE = '22023';
      END IF;
      FOR item IN
        SELECT t.provider_code, a.account_fingerprint, t.external_transaction_id,
               t.payment_reference, t.amount_minor_units, t.currency_code,
               t.occurred_at, t.posted_at, t.payload_sha256, t.provider_status
          FROM public.rinovyx_bank_transactions t
          JOIN public.rinovyx_bank_accounts a ON a.bank_account_id = t.bank_account_id
         WHERE t.reconciliation_state = 'unmatched'
           AND t.provider_status = 'posted'
           AND a.status = 'active'
           AND EXISTS (
             SELECT 1
               FROM public.rinovyx_settlement_payment_submissions p
               JOIN public.rinovyx_daily_settlement_statements s
                 ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
              WHERE p.payment_reference = t.payment_reference
                AND (t.last_reconciled_at IS NULL
                     OR p.submitted_at > t.last_reconciled_at
                     OR s.updated_at > t.last_reconciled_at)
           )
         ORDER BY t.received_at, t.bank_transaction_id
         LIMIT p_limit
         FOR UPDATE OF t SKIP LOCKED
      LOOP
        outcome := public.rinovyx_reconcile_bank_transaction(
          item.provider_code, item.account_fingerprint, item.external_transaction_id,
          item.payment_reference, item.amount_minor_units, item.currency_code,
          item.occurred_at, item.posted_at, item.payload_sha256, item.provider_status
        );
        results := results || jsonb_build_array(outcome);
      END LOOP;
      RETURN jsonb_build_object('processed', jsonb_array_length(results), 'results', results);
    END;
    $function$;

    GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_release_bank_reconciliation_lease(text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_get_bank_feed_cursor(text, text)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_advance_bank_feed_cursor(text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;

    GRANT SELECT, INSERT, UPDATE ON public.rinovyx_bank_accounts,
      public.rinovyx_bank_feed_cursors, public.rinovyx_bank_reconciliation_leases,
      public.rinovyx_bank_transactions,
      public.rinovyx_bank_reconciliation_events TO infinyx_platform_finance_executor;
    GRANT SELECT ON public.rinovyx_settlement_payment_submissions,
      public.rinovyx_daily_settlement_statements TO infinyx_platform_finance_executor;
    GRANT UPDATE (state, verified_by_user_id, verified_by_service_id, verified_at)
      ON public.rinovyx_settlement_payment_submissions TO infinyx_platform_finance_executor;
    GRANT UPDATE (state, settled_at, updated_at)
      ON public.rinovyx_daily_settlement_statements TO infinyx_platform_finance_executor;
    GRANT INSERT (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
      amount_minor_units, idempotency_key, metadata)
      ON public.rinovyx_financial_ledger TO infinyx_platform_finance_executor;

    GRANT EXECUTE ON FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer),
      public.rinovyx_release_bank_reconciliation_lease(text, text, uuid)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_bank_feed_cursor(text, text)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_advance_bank_feed_cursor(text, text, text)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      TO infinyx_bank_reconciliation;

    REVOKE ALL ON public.rinovyx_bank_accounts, public.rinovyx_bank_feed_cursors,
      public.rinovyx_bank_reconciliation_leases, public.rinovyx_bank_transactions, public.rinovyx_bank_reconciliation_events FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer),
      public.rinovyx_release_bank_reconciliation_lease(text, text, uuid),
      public.rinovyx_get_bank_feed_cursor(text, text),
      public.rinovyx_advance_bank_feed_cursor(text, text, text) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid),
      public.platform_reject_payment(uuid, uuid, text) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      FROM PUBLIC, infinyx_app;
    GRANT USAGE ON SCHEMA public TO infinyx_bank_reconciliation;
    REVOKE DELETE ON public.rinovyx_bank_transactions,
      public.rinovyx_bank_reconciliation_events FROM infinyx_platform_finance_executor;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 040 is forward-only: rolling back would remove bank transaction evidence, reconciliation history and service verification records.'
  );
};
),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      status varchar(16) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'active', 'disabled')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      activated_at timestamptz,
      CHECK ((status = 'active' AND activated_at IS NOT NULL) OR status <> 'active')
    );

    CREATE TABLE public.rinovyx_bank_feed_cursors (
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      cursor_value varchar(2048),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (provider_code, bank_account_id)
    );

    CREATE TABLE public.rinovyx_bank_reconciliation_leases (
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      lease_owner_id uuid,
      lease_expires_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (provider_code, bank_account_id),
      CHECK ((lease_owner_id IS NULL AND lease_expires_at IS NULL)
          OR (lease_owner_id IS NOT NULL AND lease_expires_at IS NOT NULL))
    );

    CREATE TABLE public.rinovyx_bank_transactions (
      bank_transaction_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      external_transaction_id varchar(160) NOT NULL,
      payment_reference varchar(160) NOT NULL,
      amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      occurred_at timestamptz NOT NULL,
      posted_at timestamptz NOT NULL,
      payload_sha256 char(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
      provider_status varchar(16) NOT NULL CHECK (provider_status IN ('posted', 'pending', 'reversed')),
      reconciliation_state varchar(16) NOT NULL DEFAULT 'unmatched'
        CHECK (reconciliation_state IN ('unmatched', 'matched')),
      unmatched_reason varchar(40),
      last_reconciled_at timestamptz,
      tenant_id text REFERENCES public.tenants(id) ON DELETE RESTRICT,
      payment_submission_id uuid REFERENCES public.rinovyx_settlement_payment_submissions(payment_submission_id) ON DELETE RESTRICT,
      received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_bank_transaction_provider_identity_unique
        UNIQUE (provider_code, bank_account_id, external_transaction_id),
      CONSTRAINT rinovyx_bank_transaction_match_shape CHECK (
        (reconciliation_state = 'matched' AND tenant_id IS NOT NULL
          AND payment_submission_id IS NOT NULL AND unmatched_reason IS NULL)
        OR (reconciliation_state = 'unmatched' AND tenant_id IS NULL
          AND payment_submission_id IS NULL)
      ),
      CONSTRAINT rinovyx_bank_transaction_match_payment_unique UNIQUE (payment_submission_id)
    );

    CREATE TABLE public.rinovyx_bank_reconciliation_events (
      event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bank_transaction_id uuid NOT NULL REFERENCES public.rinovyx_bank_transactions(bank_transaction_id) ON DELETE RESTRICT,
      outcome varchar(16) NOT NULL CHECK (outcome IN ('matched', 'unmatched', 'duplicate')),
      reason_code varchar(40),
      database_session_role name NOT NULL,
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );

    CREATE FUNCTION public.guard_rinovyx_bank_evidence_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF TG_TABLE_NAME = 'rinovyx_bank_reconciliation_events' OR TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'RINOVYX bank evidence and reconciliation events are append-only';
      END IF;
      IF OLD.reconciliation_state <> 'unmatched'
         OR NEW.provider_code IS DISTINCT FROM OLD.provider_code
         OR NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id
         OR NEW.external_transaction_id IS DISTINCT FROM OLD.external_transaction_id
         OR NEW.payment_reference IS DISTINCT FROM OLD.payment_reference
         OR NEW.amount_minor_units IS DISTINCT FROM OLD.amount_minor_units
         OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
         OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
         OR NEW.posted_at IS DISTINCT FROM OLD.posted_at
         OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256
         OR NEW.provider_status IS DISTINCT FROM OLD.provider_status
         OR NEW.received_at IS DISTINCT FROM OLD.received_at
         OR (NEW.reconciliation_state = 'matched' AND
             (NEW.tenant_id IS NULL OR NEW.payment_submission_id IS NULL OR NEW.unmatched_reason IS NOT NULL))
         OR (NEW.reconciliation_state = 'unmatched' AND
             (NEW.tenant_id IS NOT NULL OR NEW.payment_submission_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'Invalid RINOVYX bank evidence transition';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_bank_transaction_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_bank_transactions
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_bank_evidence_mutation();
    CREATE TRIGGER rinovyx_bank_event_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_bank_reconciliation_events
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_bank_evidence_mutation();

    ALTER TABLE public.rinovyx_settlement_payment_submissions
      ADD COLUMN verified_by_service_id varchar(64);

    DO $verified_constraint$
    DECLARE item record;
    BEGIN
      FOR item IN
        SELECT conname FROM pg_catalog.pg_constraint
         WHERE conrelid = 'public.rinovyx_settlement_payment_submissions'::regclass
           AND contype = 'c'
           AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%verified_by_user_id IS NOT NULL%'
      LOOP
        EXECUTE format('ALTER TABLE public.rinovyx_settlement_payment_submissions DROP CONSTRAINT %I', item.conname);
      END LOOP;
    END;
    $verified_constraint$;

    ALTER TABLE public.rinovyx_settlement_payment_submissions
      ADD CONSTRAINT rinovyx_payment_verification_actor_shape CHECK (
        state <> 'verified' OR (
          verified_at IS NOT NULL AND (
            (verified_by_user_id IS NOT NULL AND verified_by_service_id IS NULL)
            OR (verified_by_user_id IS NULL AND verified_by_service_id = 'bank-melli-reconciliation')
          )
        )
      );

    CREATE FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(
      p_provider_code text, p_account_fingerprint text, p_lease_owner_id uuid, p_lease_seconds integer
    )
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      target_account_id uuid;
      acquired boolean;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_lease_owner_id IS NULL OR p_lease_seconds IS NULL
         OR p_lease_seconds < 30 OR p_lease_seconds > 900 THEN
        RAISE EXCEPTION 'Invalid bank reconciliation lease request' USING ERRCODE = '22023';
      END IF;
      SELECT bank_account_id INTO target_account_id
        FROM public.rinovyx_bank_accounts
       WHERE provider_code = p_provider_code AND account_fingerprint = p_account_fingerprint
         AND status = 'active';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active bank account binding not found' USING ERRCODE = '42501';
      END IF;
      INSERT INTO public.rinovyx_bank_reconciliation_leases
        (provider_code, bank_account_id, lease_owner_id, lease_expires_at)
      VALUES (p_provider_code, target_account_id, p_lease_owner_id,
              clock_timestamp() + make_interval(secs => p_lease_seconds))
      ON CONFLICT (provider_code, bank_account_id)
      DO UPDATE SET lease_owner_id = EXCLUDED.lease_owner_id,
                    lease_expires_at = EXCLUDED.lease_expires_at,
                    updated_at = clock_timestamp()
        WHERE public.rinovyx_bank_reconciliation_leases.lease_expires_at IS NULL
           OR public.rinovyx_bank_reconciliation_leases.lease_expires_at <= clock_timestamp()
           OR public.rinovyx_bank_reconciliation_leases.lease_owner_id = EXCLUDED.lease_owner_id
      RETURNING true INTO acquired;
      RETURN COALESCE(acquired, false);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_release_bank_reconciliation_lease(
      p_provider_code text, p_account_fingerprint text, p_lease_owner_id uuid
    )
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE released boolean;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      UPDATE public.rinovyx_bank_reconciliation_leases l
         SET lease_owner_id = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
        FROM public.rinovyx_bank_accounts a
       WHERE l.bank_account_id = a.bank_account_id
         AND l.provider_code = p_provider_code AND a.provider_code = p_provider_code
         AND a.account_fingerprint = p_account_fingerprint
         AND l.lease_owner_id = p_lease_owner_id;
      released := FOUND;
      RETURN released;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_get_bank_feed_cursor(p_provider_code text, p_account_fingerprint text)
    RETURNS text LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result text;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      SELECT c.cursor_value INTO result
        FROM public.rinovyx_bank_feed_cursors c
        JOIN public.rinovyx_bank_accounts a ON a.bank_account_id = c.bank_account_id
       WHERE c.provider_code = p_provider_code AND a.account_fingerprint = p_account_fingerprint
         AND a.provider_code = p_provider_code AND a.status = 'active';
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_advance_bank_feed_cursor(
      p_provider_code text, p_account_fingerprint text, p_cursor_value text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target_account_id uuid;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_cursor_value IS NULL OR length(p_cursor_value) NOT BETWEEN 1 AND 2048
         OR p_cursor_value ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Invalid bank feed cursor' USING ERRCODE = '22023';
      END IF;
      SELECT bank_account_id INTO target_account_id
        FROM public.rinovyx_bank_accounts
       WHERE provider_code = p_provider_code AND account_fingerprint = p_account_fingerprint
         AND status = 'active';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active bank account binding not found' USING ERRCODE = '42501';
      END IF;
      INSERT INTO public.rinovyx_bank_feed_cursors(provider_code, bank_account_id, cursor_value)
      VALUES (p_provider_code, target_account_id, p_cursor_value)
      ON CONFLICT (provider_code, bank_account_id)
      DO UPDATE SET cursor_value = EXCLUDED.cursor_value, updated_at = clock_timestamp();
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_reconcile_bank_transaction(
      p_provider_code text, p_account_fingerprint text, p_external_transaction_id text,
      p_payment_reference text, p_amount_minor_units bigint, p_currency_code text,
      p_occurred_at timestamptz, p_posted_at timestamptz, p_payload_sha256 text,
      p_provider_status text
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      account_row record;
      transaction_row record;
      payment_row record;
      candidate_count integer;
      verified_amount numeric;
      new_transaction_id uuid;
      result_kind text;
      result_reason text;
      matched_payment_submission_id uuid;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_provider_code IS NULL OR p_provider_code <> btrim(p_provider_code)
         OR length(p_provider_code) NOT BETWEEN 2 AND 64 OR p_provider_code ~ '[[:cntrl:]]'
         OR p_account_fingerprint IS NULL
         OR p_external_transaction_id IS NULL OR p_external_transaction_id <> btrim(p_external_transaction_id)
         OR length(p_external_transaction_id) NOT BETWEEN 1 AND 160 OR p_external_transaction_id ~ '[[:cntrl:]]'
         OR p_payment_reference IS NULL OR p_payment_reference <> btrim(p_payment_reference)
         OR length(p_payment_reference) NOT BETWEEN 1 AND 160 OR p_payment_reference ~ '[[:cntrl:]]'
         OR p_amount_minor_units IS NULL OR p_amount_minor_units <= 0
         OR p_currency_code IS NULL OR p_currency_code !~ '^[A-Z]{3}$'
         OR p_occurred_at IS NULL OR p_posted_at IS NULL OR p_posted_at < p_occurred_at
         OR p_payload_sha256 IS NULL OR p_payload_sha256 !~ '^[a-f0-9]{64}$'
         OR p_provider_status IS NULL OR p_provider_status NOT IN ('posted', 'pending', 'reversed') THEN
        RAISE EXCEPTION 'Invalid normalized bank transaction' USING ERRCODE = '22023';
      END IF;
      IF p_provider_status <> 'posted' THEN
        RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'provider_transaction_not_final');
      END IF;

      SELECT * INTO account_row
        FROM public.rinovyx_bank_accounts
       WHERE account_fingerprint = p_account_fingerprint
         AND provider_code = p_provider_code AND status = 'active'
       FOR SHARE;
      IF NOT FOUND OR account_row.currency_code <> p_currency_code THEN
        RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'account_or_currency_mismatch');
      END IF;

      INSERT INTO public.rinovyx_bank_transactions
        (provider_code, bank_account_id, external_transaction_id, payment_reference,
         amount_minor_units, currency_code, occurred_at, posted_at, payload_sha256, provider_status)
      VALUES
        (p_provider_code, account_row.bank_account_id, p_external_transaction_id, p_payment_reference,
         p_amount_minor_units, p_currency_code, p_occurred_at, p_posted_at, p_payload_sha256, p_provider_status)
      ON CONFLICT (provider_code, bank_account_id, external_transaction_id) DO NOTHING
      RETURNING bank_transaction_id INTO new_transaction_id;

      IF new_transaction_id IS NULL THEN
        SELECT bank_transaction_id, reconciliation_state, payload_sha256
          INTO transaction_row
          FROM public.rinovyx_bank_transactions
         WHERE provider_code = p_provider_code AND bank_account_id = account_row.bank_account_id
           AND external_transaction_id = p_external_transaction_id
         FOR UPDATE;
        IF transaction_row.reconciliation_state = 'matched' THEN
          INSERT INTO public.rinovyx_bank_reconciliation_events
            (bank_transaction_id, outcome, reason_code, database_session_role)
          VALUES (transaction_row.bank_transaction_id, 'duplicate', 'provider_transaction_replayed', session_user);
          RETURN jsonb_build_object('kind', 'duplicate', 'bankTransactionId', transaction_row.bank_transaction_id);
        END IF;
        IF transaction_row.payload_sha256 <> p_payload_sha256 THEN
          INSERT INTO public.rinovyx_bank_reconciliation_events
            (bank_transaction_id, outcome, reason_code, database_session_role)
          VALUES (transaction_row.bank_transaction_id, 'unmatched', 'provider_payload_changed', session_user);
          RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'provider_payload_changed',
                                    'bankTransactionId', transaction_row.bank_transaction_id);
        END IF;
        new_transaction_id := transaction_row.bank_transaction_id;
      END IF;

      SELECT count(*) INTO candidate_count
        FROM public.rinovyx_settlement_payment_submissions p
        JOIN public.rinovyx_daily_settlement_statements s
          ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
       WHERE p.payment_reference = p_payment_reference
         AND p.state = 'submitted' AND s.state = 'closed';

      IF candidate_count = 0 THEN
        result_reason := 'no_eligible_payment_reference';
      ELSIF candidate_count > 1 THEN
        result_reason := 'ambiguous_payment_reference';
      ELSE
        SELECT p.tenant_id, s.settlement_date INTO payment_row
          FROM public.rinovyx_settlement_payment_submissions p
          JOIN public.rinovyx_daily_settlement_statements s
            ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
         WHERE p.payment_reference = p_payment_reference
           AND p.state = 'submitted' AND s.state = 'closed';

        PERFORM pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtextextended(
            'rinovyx-settlement:' || payment_row.tenant_id || ':' || payment_row.settlement_date::text, 0
          )
        );

        SELECT p.payment_submission_id, p.tenant_id, p.statement_id, p.amount_minor_units,
               p.currency_code, p.state AS payment_state, s.state AS statement_state,
               s.currency_code AS statement_currency_code, s.amount_due_minor_units,
               s.disputed_amount_minor_units, s.settlement_date
          INTO payment_row
          FROM public.rinovyx_settlement_payment_submissions p
          JOIN public.rinovyx_daily_settlement_statements s
            ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
         WHERE p.payment_reference = p_payment_reference
           AND p.state = 'submitted' AND s.state = 'closed'
         FOR UPDATE OF p, s;

        IF NOT FOUND THEN
          result_reason := 'payment_no_longer_eligible';
        ELSE
          SELECT COALESCE(SUM(v.amount_minor_units), 0) INTO verified_amount
            FROM public.rinovyx_settlement_payment_submissions v
           WHERE v.tenant_id = payment_row.tenant_id
             AND v.statement_id = payment_row.statement_id AND v.state = 'verified';

          IF payment_row.currency_code <> p_currency_code
             OR payment_row.statement_currency_code <> p_currency_code
             OR payment_row.amount_minor_units::numeric <> p_amount_minor_units::numeric
             OR p_amount_minor_units::numeric <>
                (payment_row.amount_due_minor_units::numeric
                 - payment_row.disputed_amount_minor_units::numeric - verified_amount) THEN
            result_reason := 'amount_or_currency_mismatch';
          ELSE
            UPDATE public.rinovyx_settlement_payment_submissions
               SET state = 'verified', verified_by_user_id = NULL,
                   verified_by_service_id = 'bank-melli-reconciliation',
                   verified_at = clock_timestamp()
             WHERE payment_submission_id = payment_row.payment_submission_id
               AND tenant_id = payment_row.tenant_id AND state = 'submitted';

            UPDATE public.rinovyx_daily_settlement_statements s
               SET state = CASE
                     WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                       SELECT COALESCE(SUM(v.amount_minor_units), 0)
                         FROM public.rinovyx_settlement_payment_submissions v
                        WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                          AND v.state = 'verified'
                     ) THEN 'settled' ELSE 'closed' END,
                   settled_at = CASE
                     WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                       SELECT COALESCE(SUM(v.amount_minor_units), 0)
                         FROM public.rinovyx_settlement_payment_submissions v
                        WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                          AND v.state = 'verified'
                     ) THEN clock_timestamp() ELSE NULL END,
                   updated_at = clock_timestamp()
             WHERE s.tenant_id = payment_row.tenant_id
               AND s.statement_id = payment_row.statement_id AND s.state = 'closed';

            INSERT INTO public.rinovyx_financial_ledger
              (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
               amount_minor_units, idempotency_key, metadata)
            VALUES
              (gen_random_uuid(), payment_row.tenant_id, 'settlement_verified',
               payment_row.statement_id, p_currency_code, -p_amount_minor_units,
               'bank-settlement-verified:' || new_transaction_id::text,
               jsonb_build_object('bankTransactionId', new_transaction_id::text,
                                  'providerCode', p_provider_code,
                                  'paymentSubmissionId', payment_row.payment_submission_id::text,
                                  'verificationMethod', 'bank_api'));

            UPDATE public.rinovyx_bank_transactions
               SET reconciliation_state = 'matched', unmatched_reason = NULL,
                   tenant_id = payment_row.tenant_id,
                   payment_submission_id = payment_row.payment_submission_id
             WHERE bank_transaction_id = new_transaction_id;
            matched_payment_submission_id := payment_row.payment_submission_id;
            result_kind := 'matched';
          END IF;
        END IF;
      END IF;

      IF result_kind IS DISTINCT FROM 'matched' THEN
        UPDATE public.rinovyx_bank_transactions
           SET unmatched_reason = COALESCE(result_reason, 'unmatched'),
               last_reconciled_at = clock_timestamp()
         WHERE bank_transaction_id = new_transaction_id;
        result_kind := 'unmatched';
      END IF;

      INSERT INTO public.rinovyx_bank_reconciliation_events
        (bank_transaction_id, outcome, reason_code, database_session_role)
      VALUES (new_transaction_id, result_kind, result_reason, session_user);

      RETURN jsonb_build_object('kind', result_kind, 'reason', result_reason,
                                'bankTransactionId', new_transaction_id,
                                'paymentSubmissionId', matched_payment_submission_id);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(p_limit integer DEFAULT 100)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      item record;
      outcome jsonb;
      results jsonb := '[]'::jsonb;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
        RAISE EXCEPTION 'Invalid bank reconciliation batch size' USING ERRCODE = '22023';
      END IF;
      FOR item IN
        SELECT t.provider_code, a.account_fingerprint, t.external_transaction_id,
               t.payment_reference, t.amount_minor_units, t.currency_code,
               t.occurred_at, t.posted_at, t.payload_sha256, t.provider_status
          FROM public.rinovyx_bank_transactions t
          JOIN public.rinovyx_bank_accounts a ON a.bank_account_id = t.bank_account_id
         WHERE t.reconciliation_state = 'unmatched'
           AND t.provider_status = 'posted'
           AND a.status = 'active'
           AND EXISTS (
             SELECT 1
               FROM public.rinovyx_settlement_payment_submissions p
               JOIN public.rinovyx_daily_settlement_statements s
                 ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
              WHERE p.payment_reference = t.payment_reference
                AND (t.last_reconciled_at IS NULL
                     OR p.submitted_at > t.last_reconciled_at
                     OR s.updated_at > t.last_reconciled_at)
           )
         ORDER BY t.received_at, t.bank_transaction_id
         LIMIT p_limit
         FOR UPDATE OF t SKIP LOCKED
      LOOP
        outcome := public.rinovyx_reconcile_bank_transaction(
          item.provider_code, item.account_fingerprint, item.external_transaction_id,
          item.payment_reference, item.amount_minor_units, item.currency_code,
          item.occurred_at, item.posted_at, item.payload_sha256, item.provider_status
        );
        results := results || jsonb_build_array(outcome);
      END LOOP;
      RETURN jsonb_build_object('processed', jsonb_array_length(results), 'results', results);
    END;
    $function$;

    GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_release_bank_reconciliation_lease(text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_get_bank_feed_cursor(text, text)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_advance_bank_feed_cursor(text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;

    GRANT SELECT, INSERT, UPDATE ON public.rinovyx_bank_accounts,
      public.rinovyx_bank_feed_cursors, public.rinovyx_bank_reconciliation_leases,
      public.rinovyx_bank_transactions,
      public.rinovyx_bank_reconciliation_events TO infinyx_platform_finance_executor;
    GRANT SELECT ON public.rinovyx_settlement_payment_submissions,
      public.rinovyx_daily_settlement_statements TO infinyx_platform_finance_executor;
    GRANT UPDATE (state, verified_by_user_id, verified_by_service_id, verified_at)
      ON public.rinovyx_settlement_payment_submissions TO infinyx_platform_finance_executor;
    GRANT UPDATE (state, settled_at, updated_at)
      ON public.rinovyx_daily_settlement_statements TO infinyx_platform_finance_executor;
    GRANT INSERT (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
      amount_minor_units, idempotency_key, metadata)
      ON public.rinovyx_financial_ledger TO infinyx_platform_finance_executor;

    GRANT EXECUTE ON FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer),
      public.rinovyx_release_bank_reconciliation_lease(text, text, uuid)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_bank_feed_cursor(text, text)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_advance_bank_feed_cursor(text, text, text)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      TO infinyx_bank_reconciliation;

    REVOKE ALL ON public.rinovyx_bank_accounts, public.rinovyx_bank_feed_cursors,
      public.rinovyx_bank_reconciliation_leases, public.rinovyx_bank_transactions, public.rinovyx_bank_reconciliation_events FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer),
      public.rinovyx_release_bank_reconciliation_lease(text, text, uuid),
      public.rinovyx_get_bank_feed_cursor(text, text),
      public.rinovyx_advance_bank_feed_cursor(text, text, text) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid),
      public.platform_reject_payment(uuid, uuid, text) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      FROM PUBLIC, infinyx_app;
    GRANT USAGE ON SCHEMA public TO infinyx_bank_reconciliation;
    REVOKE DELETE ON public.rinovyx_bank_transactions,
      public.rinovyx_bank_reconciliation_events FROM infinyx_platform_finance_executor;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 040 is forward-only: rolling back would remove bank transaction evidence, reconciliation history and service verification records.'
  );
};
),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      status varchar(16) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'active', 'disabled')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      activated_at timestamptz,
      CHECK ((status = 'active' AND activated_at IS NOT NULL) OR status <> 'active')
    );

    CREATE TABLE public.rinovyx_bank_feed_cursors (
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      cursor_value varchar(2048),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (provider_code, bank_account_id)
    );

    CREATE TABLE public.rinovyx_bank_reconciliation_leases (
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      lease_owner_id uuid,
      lease_expires_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (provider_code, bank_account_id),
      CHECK ((lease_owner_id IS NULL AND lease_expires_at IS NULL)
          OR (lease_owner_id IS NOT NULL AND lease_expires_at IS NOT NULL))
    );

    CREATE TABLE public.rinovyx_bank_transactions (
      bank_transaction_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_code varchar(64) NOT NULL,
      bank_account_id uuid NOT NULL REFERENCES public.rinovyx_bank_accounts(bank_account_id) ON DELETE RESTRICT,
      external_transaction_id varchar(160) NOT NULL,
      payment_reference varchar(160) NOT NULL,
      amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      occurred_at timestamptz NOT NULL,
      posted_at timestamptz NOT NULL,
      payload_sha256 char(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
      provider_status varchar(16) NOT NULL CHECK (provider_status IN ('posted', 'pending', 'reversed')),
      reconciliation_state varchar(16) NOT NULL DEFAULT 'unmatched'
        CHECK (reconciliation_state IN ('unmatched', 'matched')),
      unmatched_reason varchar(40),
      last_reconciled_at timestamptz,
      tenant_id text REFERENCES public.tenants(id) ON DELETE RESTRICT,
      payment_submission_id uuid REFERENCES public.rinovyx_settlement_payment_submissions(payment_submission_id) ON DELETE RESTRICT,
      received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_bank_transaction_provider_identity_unique
        UNIQUE (provider_code, bank_account_id, external_transaction_id),
      CONSTRAINT rinovyx_bank_transaction_match_shape CHECK (
        (reconciliation_state = 'matched' AND tenant_id IS NOT NULL
          AND payment_submission_id IS NOT NULL AND unmatched_reason IS NULL)
        OR (reconciliation_state = 'unmatched' AND tenant_id IS NULL
          AND payment_submission_id IS NULL)
      ),
      CONSTRAINT rinovyx_bank_transaction_match_payment_unique UNIQUE (payment_submission_id)
    );

    CREATE TABLE public.rinovyx_bank_reconciliation_events (
      event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bank_transaction_id uuid NOT NULL REFERENCES public.rinovyx_bank_transactions(bank_transaction_id) ON DELETE RESTRICT,
      outcome varchar(16) NOT NULL CHECK (outcome IN ('matched', 'unmatched', 'duplicate')),
      reason_code varchar(40),
      database_session_role name NOT NULL,
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );

    CREATE FUNCTION public.guard_rinovyx_bank_evidence_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF TG_TABLE_NAME = 'rinovyx_bank_reconciliation_events' OR TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'RINOVYX bank evidence and reconciliation events are append-only';
      END IF;
      IF OLD.reconciliation_state <> 'unmatched'
         OR NEW.provider_code IS DISTINCT FROM OLD.provider_code
         OR NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id
         OR NEW.external_transaction_id IS DISTINCT FROM OLD.external_transaction_id
         OR NEW.payment_reference IS DISTINCT FROM OLD.payment_reference
         OR NEW.amount_minor_units IS DISTINCT FROM OLD.amount_minor_units
         OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
         OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
         OR NEW.posted_at IS DISTINCT FROM OLD.posted_at
         OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256
         OR NEW.provider_status IS DISTINCT FROM OLD.provider_status
         OR NEW.received_at IS DISTINCT FROM OLD.received_at
         OR (NEW.reconciliation_state = 'matched' AND
             (NEW.tenant_id IS NULL OR NEW.payment_submission_id IS NULL OR NEW.unmatched_reason IS NOT NULL))
         OR (NEW.reconciliation_state = 'unmatched' AND
             (NEW.tenant_id IS NOT NULL OR NEW.payment_submission_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'Invalid RINOVYX bank evidence transition';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_bank_transaction_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_bank_transactions
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_bank_evidence_mutation();
    CREATE TRIGGER rinovyx_bank_event_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_bank_reconciliation_events
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_bank_evidence_mutation();

    ALTER TABLE public.rinovyx_settlement_payment_submissions
      ADD COLUMN verified_by_service_id varchar(64);

    DO $verified_constraint$
    DECLARE item record;
    BEGIN
      FOR item IN
        SELECT conname FROM pg_catalog.pg_constraint
         WHERE conrelid = 'public.rinovyx_settlement_payment_submissions'::regclass
           AND contype = 'c'
           AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%verified_by_user_id IS NOT NULL%'
      LOOP
        EXECUTE format('ALTER TABLE public.rinovyx_settlement_payment_submissions DROP CONSTRAINT %I', item.conname);
      END LOOP;
    END;
    $verified_constraint$;

    ALTER TABLE public.rinovyx_settlement_payment_submissions
      ADD CONSTRAINT rinovyx_payment_verification_actor_shape CHECK (
        state <> 'verified' OR (
          verified_at IS NOT NULL AND (
            (verified_by_user_id IS NOT NULL AND verified_by_service_id IS NULL)
            OR (verified_by_user_id IS NULL AND verified_by_service_id = 'bank-melli-reconciliation')
          )
        )
      );

    CREATE FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(
      p_provider_code text, p_account_fingerprint text, p_lease_owner_id uuid, p_lease_seconds integer
    )
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      target_account_id uuid;
      acquired boolean;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_lease_owner_id IS NULL OR p_lease_seconds IS NULL
         OR p_lease_seconds < 30 OR p_lease_seconds > 900 THEN
        RAISE EXCEPTION 'Invalid bank reconciliation lease request' USING ERRCODE = '22023';
      END IF;
      SELECT bank_account_id INTO target_account_id
        FROM public.rinovyx_bank_accounts
       WHERE provider_code = p_provider_code AND account_fingerprint = p_account_fingerprint
         AND status = 'active';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active bank account binding not found' USING ERRCODE = '42501';
      END IF;
      INSERT INTO public.rinovyx_bank_reconciliation_leases
        (provider_code, bank_account_id, lease_owner_id, lease_expires_at)
      VALUES (p_provider_code, target_account_id, p_lease_owner_id,
              clock_timestamp() + make_interval(secs => p_lease_seconds))
      ON CONFLICT (provider_code, bank_account_id)
      DO UPDATE SET lease_owner_id = EXCLUDED.lease_owner_id,
                    lease_expires_at = EXCLUDED.lease_expires_at,
                    updated_at = clock_timestamp()
        WHERE public.rinovyx_bank_reconciliation_leases.lease_expires_at IS NULL
           OR public.rinovyx_bank_reconciliation_leases.lease_expires_at <= clock_timestamp()
           OR public.rinovyx_bank_reconciliation_leases.lease_owner_id = EXCLUDED.lease_owner_id
      RETURNING true INTO acquired;
      RETURN COALESCE(acquired, false);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_release_bank_reconciliation_lease(
      p_provider_code text, p_account_fingerprint text, p_lease_owner_id uuid
    )
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE released boolean;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      UPDATE public.rinovyx_bank_reconciliation_leases l
         SET lease_owner_id = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
        FROM public.rinovyx_bank_accounts a
       WHERE l.bank_account_id = a.bank_account_id
         AND l.provider_code = p_provider_code AND a.provider_code = p_provider_code
         AND a.account_fingerprint = p_account_fingerprint
         AND l.lease_owner_id = p_lease_owner_id;
      released := FOUND;
      RETURN released;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_get_bank_feed_cursor(p_provider_code text, p_account_fingerprint text)
    RETURNS text LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result text;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      SELECT c.cursor_value INTO result
        FROM public.rinovyx_bank_feed_cursors c
        JOIN public.rinovyx_bank_accounts a ON a.bank_account_id = c.bank_account_id
       WHERE c.provider_code = p_provider_code AND a.account_fingerprint = p_account_fingerprint
         AND a.provider_code = p_provider_code AND a.status = 'active';
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_advance_bank_feed_cursor(
      p_provider_code text, p_account_fingerprint text, p_cursor_value text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target_account_id uuid;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_cursor_value IS NULL OR length(p_cursor_value) NOT BETWEEN 1 AND 2048
         OR p_cursor_value ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Invalid bank feed cursor' USING ERRCODE = '22023';
      END IF;
      SELECT bank_account_id INTO target_account_id
        FROM public.rinovyx_bank_accounts
       WHERE provider_code = p_provider_code AND account_fingerprint = p_account_fingerprint
         AND status = 'active';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active bank account binding not found' USING ERRCODE = '42501';
      END IF;
      INSERT INTO public.rinovyx_bank_feed_cursors(provider_code, bank_account_id, cursor_value)
      VALUES (p_provider_code, target_account_id, p_cursor_value)
      ON CONFLICT (provider_code, bank_account_id)
      DO UPDATE SET cursor_value = EXCLUDED.cursor_value, updated_at = clock_timestamp();
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_reconcile_bank_transaction(
      p_provider_code text, p_account_fingerprint text, p_external_transaction_id text,
      p_payment_reference text, p_amount_minor_units bigint, p_currency_code text,
      p_occurred_at timestamptz, p_posted_at timestamptz, p_payload_sha256 text,
      p_provider_status text
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      account_row record;
      transaction_row record;
      payment_row record;
      candidate_count integer;
      verified_amount numeric;
      new_transaction_id uuid;
      result_kind text;
      result_reason text;
      matched_payment_submission_id uuid;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_provider_code IS NULL OR p_provider_code <> btrim(p_provider_code)
         OR length(p_provider_code) NOT BETWEEN 2 AND 64 OR p_provider_code ~ '[[:cntrl:]]'
         OR p_account_fingerprint IS NULL
         OR p_external_transaction_id IS NULL OR p_external_transaction_id <> btrim(p_external_transaction_id)
         OR length(p_external_transaction_id) NOT BETWEEN 1 AND 160 OR p_external_transaction_id ~ '[[:cntrl:]]'
         OR p_payment_reference IS NULL OR p_payment_reference <> btrim(p_payment_reference)
         OR length(p_payment_reference) NOT BETWEEN 1 AND 160 OR p_payment_reference ~ '[[:cntrl:]]'
         OR p_amount_minor_units IS NULL OR p_amount_minor_units <= 0
         OR p_currency_code IS NULL OR p_currency_code !~ '^[A-Z]{3}$'
         OR p_occurred_at IS NULL OR p_posted_at IS NULL OR p_posted_at < p_occurred_at
         OR p_payload_sha256 IS NULL OR p_payload_sha256 !~ '^[a-f0-9]{64}$'
         OR p_provider_status IS NULL OR p_provider_status NOT IN ('posted', 'pending', 'reversed') THEN
        RAISE EXCEPTION 'Invalid normalized bank transaction' USING ERRCODE = '22023';
      END IF;
      IF p_provider_status <> 'posted' THEN
        RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'provider_transaction_not_final');
      END IF;

      SELECT * INTO account_row
        FROM public.rinovyx_bank_accounts
       WHERE account_fingerprint = p_account_fingerprint
         AND provider_code = p_provider_code AND status = 'active'
       FOR SHARE;
      IF NOT FOUND OR account_row.currency_code <> p_currency_code THEN
        RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'account_or_currency_mismatch');
      END IF;

      INSERT INTO public.rinovyx_bank_transactions
        (provider_code, bank_account_id, external_transaction_id, payment_reference,
         amount_minor_units, currency_code, occurred_at, posted_at, payload_sha256, provider_status)
      VALUES
        (p_provider_code, account_row.bank_account_id, p_external_transaction_id, p_payment_reference,
         p_amount_minor_units, p_currency_code, p_occurred_at, p_posted_at, p_payload_sha256, p_provider_status)
      ON CONFLICT (provider_code, bank_account_id, external_transaction_id) DO NOTHING
      RETURNING bank_transaction_id INTO new_transaction_id;

      IF new_transaction_id IS NULL THEN
        SELECT bank_transaction_id, reconciliation_state, payload_sha256
          INTO transaction_row
          FROM public.rinovyx_bank_transactions
         WHERE provider_code = p_provider_code AND bank_account_id = account_row.bank_account_id
           AND external_transaction_id = p_external_transaction_id
         FOR UPDATE;
        IF transaction_row.reconciliation_state = 'matched' THEN
          INSERT INTO public.rinovyx_bank_reconciliation_events
            (bank_transaction_id, outcome, reason_code, database_session_role)
          VALUES (transaction_row.bank_transaction_id, 'duplicate', 'provider_transaction_replayed', session_user);
          RETURN jsonb_build_object('kind', 'duplicate', 'bankTransactionId', transaction_row.bank_transaction_id);
        END IF;
        IF transaction_row.payload_sha256 <> p_payload_sha256 THEN
          INSERT INTO public.rinovyx_bank_reconciliation_events
            (bank_transaction_id, outcome, reason_code, database_session_role)
          VALUES (transaction_row.bank_transaction_id, 'unmatched', 'provider_payload_changed', session_user);
          RETURN jsonb_build_object('kind', 'unmatched', 'reason', 'provider_payload_changed',
                                    'bankTransactionId', transaction_row.bank_transaction_id);
        END IF;
        new_transaction_id := transaction_row.bank_transaction_id;
      END IF;

      SELECT count(*) INTO candidate_count
        FROM public.rinovyx_settlement_payment_submissions p
        JOIN public.rinovyx_daily_settlement_statements s
          ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
       WHERE p.payment_reference = p_payment_reference
         AND p.state = 'submitted' AND s.state = 'closed';

      IF candidate_count = 0 THEN
        result_reason := 'no_eligible_payment_reference';
      ELSIF candidate_count > 1 THEN
        result_reason := 'ambiguous_payment_reference';
      ELSE
        SELECT p.tenant_id, s.settlement_date INTO payment_row
          FROM public.rinovyx_settlement_payment_submissions p
          JOIN public.rinovyx_daily_settlement_statements s
            ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
         WHERE p.payment_reference = p_payment_reference
           AND p.state = 'submitted' AND s.state = 'closed';

        PERFORM pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtextextended(
            'rinovyx-settlement:' || payment_row.tenant_id || ':' || payment_row.settlement_date::text, 0
          )
        );

        SELECT p.payment_submission_id, p.tenant_id, p.statement_id, p.amount_minor_units,
               p.currency_code, p.state AS payment_state, s.state AS statement_state,
               s.currency_code AS statement_currency_code, s.amount_due_minor_units,
               s.disputed_amount_minor_units, s.settlement_date
          INTO payment_row
          FROM public.rinovyx_settlement_payment_submissions p
          JOIN public.rinovyx_daily_settlement_statements s
            ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
         WHERE p.payment_reference = p_payment_reference
           AND p.state = 'submitted' AND s.state = 'closed'
         FOR UPDATE OF p, s;

        IF NOT FOUND THEN
          result_reason := 'payment_no_longer_eligible';
        ELSE
          SELECT COALESCE(SUM(v.amount_minor_units), 0) INTO verified_amount
            FROM public.rinovyx_settlement_payment_submissions v
           WHERE v.tenant_id = payment_row.tenant_id
             AND v.statement_id = payment_row.statement_id AND v.state = 'verified';

          IF payment_row.currency_code <> p_currency_code
             OR payment_row.statement_currency_code <> p_currency_code
             OR payment_row.amount_minor_units::numeric <> p_amount_minor_units::numeric
             OR p_amount_minor_units::numeric <>
                (payment_row.amount_due_minor_units::numeric
                 - payment_row.disputed_amount_minor_units::numeric - verified_amount) THEN
            result_reason := 'amount_or_currency_mismatch';
          ELSE
            UPDATE public.rinovyx_settlement_payment_submissions
               SET state = 'verified', verified_by_user_id = NULL,
                   verified_by_service_id = 'bank-melli-reconciliation',
                   verified_at = clock_timestamp()
             WHERE payment_submission_id = payment_row.payment_submission_id
               AND tenant_id = payment_row.tenant_id AND state = 'submitted';

            UPDATE public.rinovyx_daily_settlement_statements s
               SET state = CASE
                     WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                       SELECT COALESCE(SUM(v.amount_minor_units), 0)
                         FROM public.rinovyx_settlement_payment_submissions v
                        WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                          AND v.state = 'verified'
                     ) THEN 'settled' ELSE 'closed' END,
                   settled_at = CASE
                     WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                       SELECT COALESCE(SUM(v.amount_minor_units), 0)
                         FROM public.rinovyx_settlement_payment_submissions v
                        WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                          AND v.state = 'verified'
                     ) THEN clock_timestamp() ELSE NULL END,
                   updated_at = clock_timestamp()
             WHERE s.tenant_id = payment_row.tenant_id
               AND s.statement_id = payment_row.statement_id AND s.state = 'closed';

            INSERT INTO public.rinovyx_financial_ledger
              (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
               amount_minor_units, idempotency_key, metadata)
            VALUES
              (gen_random_uuid(), payment_row.tenant_id, 'settlement_verified',
               payment_row.statement_id, p_currency_code, -p_amount_minor_units,
               'bank-settlement-verified:' || new_transaction_id::text,
               jsonb_build_object('bankTransactionId', new_transaction_id::text,
                                  'providerCode', p_provider_code,
                                  'paymentSubmissionId', payment_row.payment_submission_id::text,
                                  'verificationMethod', 'bank_api'));

            UPDATE public.rinovyx_bank_transactions
               SET reconciliation_state = 'matched', unmatched_reason = NULL,
                   tenant_id = payment_row.tenant_id,
                   payment_submission_id = payment_row.payment_submission_id
             WHERE bank_transaction_id = new_transaction_id;
            matched_payment_submission_id := payment_row.payment_submission_id;
            result_kind := 'matched';
          END IF;
        END IF;
      END IF;

      IF result_kind IS DISTINCT FROM 'matched' THEN
        UPDATE public.rinovyx_bank_transactions
           SET unmatched_reason = COALESCE(result_reason, 'unmatched'),
               last_reconciled_at = clock_timestamp()
         WHERE bank_transaction_id = new_transaction_id;
        result_kind := 'unmatched';
      END IF;

      INSERT INTO public.rinovyx_bank_reconciliation_events
        (bank_transaction_id, outcome, reason_code, database_session_role)
      VALUES (new_transaction_id, result_kind, result_reason, session_user);

      RETURN jsonb_build_object('kind', result_kind, 'reason', result_reason,
                                'bankTransactionId', new_transaction_id,
                                'paymentSubmissionId', matched_payment_submission_id);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(p_limit integer DEFAULT 100)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      item record;
      outcome jsonb;
      results jsonb := '[]'::jsonb;
    BEGIN
      IF NOT pg_catalog.pg_has_role(session_user, 'infinyx_bank_reconciliation', 'member')
         OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user
                    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'Restricted bank reconciliation service identity required' USING ERRCODE = '42501';
      END IF;
      IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
        RAISE EXCEPTION 'Invalid bank reconciliation batch size' USING ERRCODE = '22023';
      END IF;
      FOR item IN
        SELECT t.provider_code, a.account_fingerprint, t.external_transaction_id,
               t.payment_reference, t.amount_minor_units, t.currency_code,
               t.occurred_at, t.posted_at, t.payload_sha256, t.provider_status
          FROM public.rinovyx_bank_transactions t
          JOIN public.rinovyx_bank_accounts a ON a.bank_account_id = t.bank_account_id
         WHERE t.reconciliation_state = 'unmatched'
           AND t.provider_status = 'posted'
           AND a.status = 'active'
           AND EXISTS (
             SELECT 1
               FROM public.rinovyx_settlement_payment_submissions p
               JOIN public.rinovyx_daily_settlement_statements s
                 ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
              WHERE p.payment_reference = t.payment_reference
                AND (t.last_reconciled_at IS NULL
                     OR p.submitted_at > t.last_reconciled_at
                     OR s.updated_at > t.last_reconciled_at)
           )
         ORDER BY t.received_at, t.bank_transaction_id
         LIMIT p_limit
         FOR UPDATE OF t SKIP LOCKED
      LOOP
        outcome := public.rinovyx_reconcile_bank_transaction(
          item.provider_code, item.account_fingerprint, item.external_transaction_id,
          item.payment_reference, item.amount_minor_units, item.currency_code,
          item.occurred_at, item.posted_at, item.payload_sha256, item.provider_status
        );
        results := results || jsonb_build_array(outcome);
      END LOOP;
      RETURN jsonb_build_object('processed', jsonb_array_length(results), 'results', results);
    END;
    $function$;

    GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_release_bank_reconciliation_lease(text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_get_bank_feed_cursor(text, text)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_advance_bank_feed_cursor(text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;

    GRANT SELECT, INSERT, UPDATE ON public.rinovyx_bank_accounts,
      public.rinovyx_bank_feed_cursors, public.rinovyx_bank_reconciliation_leases,
      public.rinovyx_bank_transactions,
      public.rinovyx_bank_reconciliation_events TO infinyx_platform_finance_executor;
    GRANT SELECT ON public.rinovyx_settlement_payment_submissions,
      public.rinovyx_daily_settlement_statements TO infinyx_platform_finance_executor;
    GRANT UPDATE (state, verified_by_user_id, verified_by_service_id, verified_at)
      ON public.rinovyx_settlement_payment_submissions TO infinyx_platform_finance_executor;
    GRANT UPDATE (state, settled_at, updated_at)
      ON public.rinovyx_daily_settlement_statements TO infinyx_platform_finance_executor;
    GRANT INSERT (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
      amount_minor_units, idempotency_key, metadata)
      ON public.rinovyx_financial_ledger TO infinyx_platform_finance_executor;

    GRANT EXECUTE ON FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer),
      public.rinovyx_release_bank_reconciliation_lease(text, text, uuid)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_bank_feed_cursor(text, text)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_advance_bank_feed_cursor(text, text, text)
      TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) TO infinyx_bank_reconciliation;
    GRANT EXECUTE ON FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      TO infinyx_bank_reconciliation;

    REVOKE ALL ON public.rinovyx_bank_accounts, public.rinovyx_bank_feed_cursors,
      public.rinovyx_bank_reconciliation_leases, public.rinovyx_bank_transactions, public.rinovyx_bank_reconciliation_events FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_acquire_bank_reconciliation_lease(text, text, uuid, integer),
      public.rinovyx_release_bank_reconciliation_lease(text, text, uuid),
      public.rinovyx_get_bank_feed_cursor(text, text),
      public.rinovyx_advance_bank_feed_cursor(text, text, text) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_reconcile_bank_transaction(
      text, text, text, text, bigint, text, timestamptz, timestamptz, text, text
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid),
      public.platform_reject_payment(uuid, uuid, text) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_reprocess_unmatched_bank_transactions(integer)
      FROM PUBLIC, infinyx_app;
    GRANT USAGE ON SCHEMA public TO infinyx_bank_reconciliation;
    REVOKE DELETE ON public.rinovyx_bank_transactions,
      public.rinovyx_bank_reconciliation_events FROM infinyx_platform_finance_executor;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 040 is forward-only: rolling back would remove bank transaction evidence, reconciliation history and service verification records.'
  );
};
