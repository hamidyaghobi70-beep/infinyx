exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      IF to_regclass('public.platform_staff_accounts') IS NOT NULL
         OR to_regclass('public.platform_roles') IS NOT NULL
         OR to_regclass('public.platform_role_permissions') IS NOT NULL
         OR to_regclass('public.platform_staff_role_assignments') IS NOT NULL THEN
        RAISE EXCEPTION 'Platform authorization objects already exist; refusing unknown schema';
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users'
           AND column_name = 'id' AND data_type = 'uuid'
      ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users'
           AND column_name = 'session_security_generation' AND data_type = 'integer'
      ) OR to_regclass('public.web_sessions') IS NULL
         OR to_regclass('public.security_audit_events') IS NULL THEN
        RAISE EXCEPTION 'Required identity, session, or audit foundation is missing';
      END IF;
    END;
    $preflight$;

    CREATE TABLE public.platform_staff_accounts (
      user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE RESTRICT,
      status varchar(16) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'suspended', 'disabled')),
      created_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      status_changed_by_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
      status_changed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT platform_staff_account_creator_separation CHECK (created_by_user_id <> user_id),
      CONSTRAINT platform_staff_account_status_actor_check CHECK (
        (status_changed_by_user_id IS NULL AND status_changed_at IS NULL)
        OR (status_changed_by_user_id IS NOT NULL AND status_changed_at IS NOT NULL
            AND status_changed_by_user_id <> user_id)
      )
    );

    CREATE TABLE public.platform_roles (
      role_key varchar(64) PRIMARY KEY,
      description varchar(256) NOT NULL,
      CHECK (role_key ~ '^platform_[a-z_]{3,56}$')
    );

    CREATE TABLE public.platform_role_permissions (
      role_key varchar(64) NOT NULL REFERENCES public.platform_roles(role_key) ON DELETE RESTRICT,
      permission_key varchar(96) NOT NULL
        CHECK (permission_key ~ '^platform\.[a-z.]{3,88}$'),
      PRIMARY KEY (role_key, permission_key)
    );

    CREATE TABLE public.platform_staff_role_assignments (
      assignment_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES public.platform_staff_accounts(user_id) ON DELETE RESTRICT,
      role_key varchar(64) NOT NULL REFERENCES public.platform_roles(role_key) ON DELETE RESTRICT,
      assigned_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      assigned_at timestamptz NOT NULL DEFAULT now(),
      revoked_by_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
      revoked_at timestamptz,
      CONSTRAINT platform_staff_assignment_actor_separation CHECK (
        assigned_by_user_id <> user_id
        AND (revoked_by_user_id IS NULL OR revoked_by_user_id <> user_id)
      ),
      CONSTRAINT platform_staff_assignment_revocation_check CHECK (
        (revoked_at IS NULL AND revoked_by_user_id IS NULL)
        OR (revoked_at IS NOT NULL AND revoked_by_user_id IS NOT NULL)
      )
    );

    CREATE UNIQUE INDEX platform_staff_active_role_unique
      ON public.platform_staff_role_assignments (user_id, role_key)
      WHERE revoked_at IS NULL;
    CREATE INDEX platform_staff_assignments_user_idx
      ON public.platform_staff_role_assignments (user_id, assigned_at DESC);
    CREATE INDEX platform_staff_assignments_role_idx
      ON public.platform_staff_role_assignments (role_key, user_id)
      WHERE revoked_at IS NULL;

    INSERT INTO public.platform_roles (role_key, description) VALUES
      ('platform_finance_viewer', 'Read-only access to platform finance records'),
      ('platform_finance_verifier', 'Verify eligible bank-transfer receipts'),
      ('platform_finance_reviewer', 'Review and reject submitted payment evidence'),
      ('platform_access_admin', 'Administer platform staff access; no finance authority'),
      ('platform_security_auditor', 'Read platform security audit records');

    INSERT INTO public.platform_role_permissions (role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.settlement.read'),
      ('platform_finance_viewer', 'platform.finance.payment.read'),
      ('platform_finance_verifier', 'platform.finance.settlement.read'),
      ('platform_finance_verifier', 'platform.finance.payment.read'),
      ('platform_finance_verifier', 'platform.finance.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.settlement.read'),
      ('platform_finance_reviewer', 'platform.finance.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.payment.reject'),
      ('platform_access_admin', 'platform.access.manage'),
      ('platform_security_auditor', 'platform.security.audit.read');

    DO $platform_executor_role$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
         WHERE rolname = 'infinyx_platform_finance_executor'
      ) THEN
        RAISE EXCEPTION 'Platform finance executor role already exists; refusing to adopt unknown privileges';
      END IF;
      EXECUTE 'CREATE ROLE infinyx_platform_finance_executor NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS';
    END;
    $platform_executor_role$;

    -- PostgreSQL 16+ creates the creator's automatic membership with SET FALSE.
    -- Temporarily enable SET ROLE only for this migration's ownership transfers.
    GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;

    GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
    GRANT SELECT (id, session_security_generation), UPDATE (session_security_generation)
      ON public.users TO infinyx_platform_finance_executor;
    GRANT SELECT (user_id, revoked_at, refresh_attempt_id),
      UPDATE (revoked_at, refresh_attempt_id)
      ON public.web_sessions TO infinyx_platform_finance_executor;

    GRANT SELECT ON public.platform_staff_accounts, public.platform_roles,
      public.platform_role_permissions, public.platform_staff_role_assignments,
      public.user_account_security, public.rinovyx_settlement_payment_submissions,
      public.rinovyx_daily_settlement_statements TO infinyx_platform_finance_executor;
    GRANT UPDATE (state, verified_by_user_id, verified_at, rejection_reason)
      ON public.rinovyx_settlement_payment_submissions TO infinyx_platform_finance_executor;
    GRANT UPDATE (state, settled_at, updated_at)
      ON public.rinovyx_daily_settlement_statements TO infinyx_platform_finance_executor;
    GRANT INSERT (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
      amount_minor_units, idempotency_key, metadata)
      ON public.rinovyx_financial_ledger TO infinyx_platform_finance_executor;
    GRANT INSERT (event_id, event_type, outcome, correlation_id, actor_user_id,
      tenant_id, resource_type, resource_id, reason_code, occurred_at)
      ON public.security_audit_events TO infinyx_platform_finance_executor;

    CREATE FUNCTION public.platform_check_permission(
      p_actor_user_id uuid,
      p_permission text
    )
    RETURNS text
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id THEN
        RETURN 'staff_inactive';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.user_account_security account
         WHERE account.user_id = p_actor_user_id AND account.status = 'active'
      ) OR NOT EXISTS (
        SELECT 1 FROM public.platform_staff_accounts staff
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
      ) THEN
        RETURN 'staff_inactive';
      END IF;
      IF EXISTS (
        SELECT 1
          FROM public.platform_staff_role_assignments assignment
          JOIN public.platform_role_permissions permission
            ON permission.role_key = assignment.role_key
         WHERE assignment.user_id = p_actor_user_id
           AND assignment.revoked_at IS NULL
           AND permission.permission_key = p_permission
      ) THEN
        RETURN 'allowed';
      END IF;
      RETURN 'permission_missing';
    END;
    $function$;

    CREATE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid,
      p_permission text,
      p_reason_code text
    )
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read',
           'platform.finance.payment.read',
           'platform.finance.payment.verify',
           'platform.finance.payment.reject',
           'platform.access.manage',
           'platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive', 'permission_missing', 'policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, reason_code, occurred_at)
      VALUES
        (gen_random_uuid(), 'authorization.denied', 'denied', gen_random_uuid(),
         p_actor_user_id, NULL, 'platform.authorization',
         p_permission, p_reason_code, clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_verify_payment(
      p_actor_user_id uuid,
      p_payment_submission_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      payment_row record;
      verified_amount numeric;
    BEGIN
      IF p_actor_user_id IS NULL OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id OR NOT EXISTS (
        SELECT 1
          FROM public.platform_staff_accounts staff
          JOIN public.platform_staff_role_assignments assignment
            ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
          JOIN public.platform_role_permissions permission
            ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id
           AND staff.status = 'active'
           AND EXISTS (SELECT 1 FROM public.user_account_security account
                        WHERE account.user_id = p_actor_user_id AND account.status = 'active')
           AND permission.permission_key = 'platform.finance.payment.verify'
      ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE = '42501';
      END IF;

      SELECT p.tenant_id, p.statement_id, s.settlement_date
        INTO payment_row
        FROM public.rinovyx_settlement_payment_submissions p
        JOIN public.rinovyx_daily_settlement_statements s
          ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
       WHERE p.payment_submission_id = p_payment_submission_id;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('kind', 'not_found');
      END IF;

      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
          'rinovyx-settlement:' || payment_row.tenant_id || ':' || payment_row.settlement_date::text, 0
        )
      );

      SELECT p.payment_submission_id, p.tenant_id, p.statement_id,
             p.amount_minor_units, p.currency_code, p.state AS payment_state,
             p.submitted_by_user_id, s.state AS statement_state,
             s.currency_code AS statement_currency_code,
             s.amount_due_minor_units, s.disputed_amount_minor_units,
             s.settlement_date
        INTO payment_row
        FROM public.rinovyx_settlement_payment_submissions p
        JOIN public.rinovyx_daily_settlement_statements s
          ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
       WHERE p.payment_submission_id = p_payment_submission_id
       FOR UPDATE OF p, s;

      IF NOT FOUND THEN
        RETURN jsonb_build_object('kind', 'not_found');
      END IF;
      IF payment_row.payment_state = 'verified' THEN
        RETURN jsonb_build_object('kind', 'already_verified', 'statementId', payment_row.statement_id);
      END IF;

      SELECT COALESCE(SUM(v.amount_minor_units), 0)
        INTO verified_amount
        FROM public.rinovyx_settlement_payment_submissions v
       WHERE v.tenant_id = payment_row.tenant_id
         AND v.statement_id = payment_row.statement_id
         AND v.state = 'verified';

      IF payment_row.payment_state <> 'submitted'
         OR payment_row.submitted_by_user_id IS NULL
         OR payment_row.submitted_by_user_id = p_actor_user_id
         OR payment_row.statement_state <> 'closed'
         OR payment_row.currency_code <> payment_row.statement_currency_code
         OR payment_row.amount_minor_units::numeric <>
            (payment_row.amount_due_minor_units::numeric
             - payment_row.disputed_amount_minor_units::numeric
             - verified_amount) THEN
        RETURN jsonb_build_object('kind', 'not_verifiable');
      END IF;

      UPDATE public.rinovyx_settlement_payment_submissions
         SET state = 'verified', verified_by_user_id = p_actor_user_id, verified_at = clock_timestamp()
       WHERE tenant_id = payment_row.tenant_id
         AND payment_submission_id = p_payment_submission_id
         AND state = 'submitted';

      UPDATE public.rinovyx_daily_settlement_statements s
         SET state = CASE
               WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                 SELECT COALESCE(SUM(v.amount_minor_units), 0)
                   FROM public.rinovyx_settlement_payment_submissions v
                  WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                    AND v.state = 'verified'
               ) THEN 'settled'
               ELSE 'closed'
             END,
             settled_at = CASE
               WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                 SELECT COALESCE(SUM(v.amount_minor_units), 0)
                   FROM public.rinovyx_settlement_payment_submissions v
                  WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                    AND v.state = 'verified'
               ) THEN clock_timestamp()
               ELSE NULL
             END,
             updated_at = clock_timestamp()
       WHERE s.tenant_id = payment_row.tenant_id
         AND s.statement_id = payment_row.statement_id
         AND s.state = 'closed';

      INSERT INTO public.rinovyx_financial_ledger
        (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
         amount_minor_units, idempotency_key, metadata)
      VALUES
        (gen_random_uuid(), payment_row.tenant_id, 'settlement_verified',
         payment_row.statement_id, payment_row.currency_code,
         -payment_row.amount_minor_units,
         'settlement-verified:' || payment_row.statement_id::text || ':' || p_payment_submission_id::text,
         jsonb_build_object('paymentSubmissionId', p_payment_submission_id::text,
                            'verifiedByUserId', p_actor_user_id::text));

      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, occurred_at)
      VALUES
        (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
         p_actor_user_id, NULL, 'platform.finance.payment_verification',
         p_payment_submission_id::text, clock_timestamp());

      RETURN jsonb_build_object('kind', 'verified', 'statementId', payment_row.statement_id);
    END;
    $function$;

    CREATE FUNCTION public.platform_reject_payment(
      p_actor_user_id uuid,
      p_payment_submission_id uuid,
      p_rejection_reason text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      payment_row record;
    BEGIN
      IF p_actor_user_id IS NULL OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id OR NOT EXISTS (
        SELECT 1
          FROM public.platform_staff_accounts staff
          JOIN public.platform_staff_role_assignments assignment
            ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
          JOIN public.platform_role_permissions permission
            ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id
           AND staff.status = 'active'
           AND EXISTS (SELECT 1 FROM public.user_account_security account
                        WHERE account.user_id = p_actor_user_id AND account.status = 'active')
           AND permission.permission_key = 'platform.finance.payment.reject'
      ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE = '42501';
      END IF;
      IF p_rejection_reason IS NULL OR length(btrim(p_rejection_reason)) < 1
         OR length(p_rejection_reason) > 500
         OR p_rejection_reason ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Invalid payment rejection reason' USING ERRCODE = '22023';
      END IF;

      SELECT p.tenant_id, p.statement_id, s.settlement_date
        INTO payment_row
        FROM public.rinovyx_settlement_payment_submissions p
        JOIN public.rinovyx_daily_settlement_statements s
          ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
       WHERE p.payment_submission_id = p_payment_submission_id;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('kind', 'not_found');
      END IF;

      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
          'rinovyx-settlement:' || payment_row.tenant_id || ':' || payment_row.settlement_date::text, 0
        )
      );

      SELECT p.payment_submission_id, p.tenant_id, p.state AS payment_state,
             p.submitted_by_user_id
        INTO payment_row
        FROM public.rinovyx_settlement_payment_submissions p
       WHERE p.payment_submission_id = p_payment_submission_id
       FOR UPDATE;

      IF NOT FOUND THEN
        RETURN jsonb_build_object('kind', 'not_found');
      END IF;
      IF payment_row.payment_state = 'rejected' THEN
        RETURN jsonb_build_object('kind', 'already_rejected');
      END IF;
      IF payment_row.payment_state <> 'submitted'
         OR payment_row.submitted_by_user_id IS NULL
         OR payment_row.submitted_by_user_id = p_actor_user_id THEN
        RETURN jsonb_build_object('kind', 'not_rejectable');
      END IF;

      UPDATE public.rinovyx_settlement_payment_submissions
         SET state = 'rejected', rejection_reason = btrim(p_rejection_reason)
       WHERE tenant_id = payment_row.tenant_id
         AND payment_submission_id = p_payment_submission_id
         AND state = 'submitted';

      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, occurred_at)
      VALUES
        (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
         p_actor_user_id, NULL, 'platform.finance.payment_rejection',
         p_payment_submission_id::text, clock_timestamp());

      RETURN jsonb_build_object('kind', 'rejected');
    END;
    $function$;

    CREATE FUNCTION public.platform_list_payment_submissions(p_actor_user_id uuid)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id OR NOT EXISTS (
        SELECT 1
          FROM public.platform_staff_accounts staff
          JOIN public.platform_staff_role_assignments assignment
            ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
          JOIN public.platform_role_permissions permission
            ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id
           AND staff.status = 'active'
           AND EXISTS (SELECT 1 FROM public.user_account_security account
                        WHERE account.user_id = p_actor_user_id AND account.status = 'active')
           AND permission.permission_key = 'platform.finance.payment.read'
      ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE = '42501';
      END IF;

      SELECT COALESCE(jsonb_agg(row_data), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentSubmissionId', p.payment_submission_id,
            'tenantId', p.tenant_id,
            'statementId', p.statement_id,
            'amountMinorUnits', p.amount_minor_units::text,
            'currencyCode', p.currency_code,
            'paymentReference', p.payment_reference,
            'evidenceNote', p.evidence_note,
            'submittedByUserId', p.submitted_by_user_id,
            'submittedAt', p.submitted_at
          ) AS row_data
            FROM public.rinovyx_settlement_payment_submissions p
           WHERE p.state = 'submitted'
           ORDER BY p.submitted_at ASC, p.payment_submission_id
           LIMIT 500
        ) queue;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_get_payment_submission(
      p_actor_user_id uuid,
      p_payment_submission_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id OR NOT EXISTS (
        SELECT 1
          FROM public.platform_staff_accounts staff
          JOIN public.platform_staff_role_assignments assignment
            ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
          JOIN public.platform_role_permissions permission
            ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id
           AND staff.status = 'active'
           AND EXISTS (SELECT 1 FROM public.user_account_security account
                        WHERE account.user_id = p_actor_user_id AND account.status = 'active')
           AND permission.permission_key = 'platform.finance.payment.read'
      ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE = '42501';
      END IF;

      SELECT jsonb_build_object(
        'paymentSubmissionId', p.payment_submission_id,
        'tenantId', p.tenant_id,
        'statementId', p.statement_id,
        'amountMinorUnits', p.amount_minor_units::text,
        'currencyCode', p.currency_code,
        'paymentReference', p.payment_reference,
        'evidenceNote', p.evidence_note,
        'state', p.state,
        'submittedByUserId', p.submitted_by_user_id,
        'submittedAt', p.submitted_at,
        'verifiedByUserId', p.verified_by_user_id,
        'verifiedAt', p.verified_at,
        'rejectionReason', p.rejection_reason
      )
        INTO result
        FROM public.rinovyx_settlement_payment_submissions p
       WHERE p.payment_submission_id = p_payment_submission_id;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_list_settlements(p_actor_user_id uuid)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id OR NOT EXISTS (
        SELECT 1
          FROM public.platform_staff_accounts staff
          JOIN public.platform_staff_role_assignments assignment
            ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
          JOIN public.platform_role_permissions permission
            ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id
           AND staff.status = 'active'
           AND EXISTS (SELECT 1 FROM public.user_account_security account
                        WHERE account.user_id = p_actor_user_id AND account.status = 'active')
           AND permission.permission_key = 'platform.finance.settlement.read'
      ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE = '42501';
      END IF;

      SELECT COALESCE(jsonb_agg(row_data), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'tenantId', s.tenant_id,
            'statementId', s.statement_id,
            'settlementDate', s.settlement_date,
            'currencyCode', s.currency_code,
            'amountDueMinorUnits', s.amount_due_minor_units::text,
            'disputedAmountMinorUnits', s.disputed_amount_minor_units::text,
            'state', s.state,
            'closedAt', s.closed_at,
            'settledAt', s.settled_at
          ) AS row_data
            FROM public.rinovyx_daily_settlement_statements s
           ORDER BY s.settlement_date DESC, s.tenant_id, s.currency_code
           LIMIT 500
        ) settlements;
      RETURN result;
    END;
    $function$;

    GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_finance_executor;

    ALTER FUNCTION public.platform_record_authorization_denial(uuid, text, text) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_check_permission(uuid, text) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_list_settlements(uuid) OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_check_permission(uuid, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_record_authorization_denial(uuid, text, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid) FROM PUBLIC;

    DO $platform_app_role$
    DECLARE
      app_role_exists boolean;
      app_role_login boolean;
      app_role_super boolean;
      app_role_bypass boolean;
      app_role_create_role boolean;
      app_role_create_db boolean;
      app_role_replication boolean;
    BEGIN
      SELECT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app'
      ) INTO app_role_exists;
      IF NOT app_role_exists THEN
        EXECUTE 'CREATE ROLE infinyx_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION';
      ELSE
        SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
          INTO app_role_login, app_role_super, app_role_bypass,
               app_role_create_role, app_role_create_db, app_role_replication
          FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app';
        IF app_role_login OR app_role_super OR app_role_bypass OR app_role_create_role
           OR app_role_create_db OR app_role_replication THEN
          RAISE EXCEPTION 'Existing infinyx_app group role has unsafe attributes';
        END IF;
      END IF;
    END;
    $platform_app_role$;

    GRANT EXECUTE ON FUNCTION public.platform_check_permission(uuid, text) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_record_authorization_denial(uuid, text, text) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_payment_submissions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_payment_submission(uuid, uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_settlements(uuid) TO infinyx_app;

    CREATE FUNCTION public.reject_platform_staff_identity_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $function$
    BEGIN
      IF TG_TABLE_NAME = 'platform_staff_role_assignments' THEN
        IF NEW.assignment_id IS DISTINCT FROM OLD.assignment_id
           OR NEW.user_id IS DISTINCT FROM OLD.user_id
           OR NEW.role_key IS DISTINCT FROM OLD.role_key
           OR NEW.assigned_by_user_id IS DISTINCT FROM OLD.assigned_by_user_id
           OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at
           OR OLD.revoked_at IS NOT NULL
           OR NEW.revoked_at IS NULL
           OR NEW.revoked_by_user_id IS NULL THEN
          RAISE EXCEPTION 'Platform role assignments are immutable except for one-way revocation';
        END IF;
      ELSIF TG_TABLE_NAME = 'platform_staff_accounts' THEN
        IF NEW.user_id IS DISTINCT FROM OLD.user_id
           OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
           OR NEW.created_at IS DISTINCT FROM OLD.created_at
           OR NEW.updated_at <= OLD.updated_at
           OR NEW.status_changed_at IS NULL
           OR NEW.status IS NOT DISTINCT FROM OLD.status
           OR NEW.status_changed_by_user_id IS NULL THEN
          RAISE EXCEPTION 'Invalid platform staff account transition';
        END IF;
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE FUNCTION public.audit_platform_staff_security_change()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      target_user_id uuid;
      actor_id uuid;
      action_name text;
      target_role text;
    BEGIN
      IF TG_TABLE_NAME = 'platform_staff_accounts' THEN
        target_user_id := NEW.user_id;
        actor_id := CASE WHEN TG_OP = 'INSERT' THEN NEW.created_by_user_id ELSE NEW.status_changed_by_user_id END;
        action_name := CASE WHEN TG_OP = 'INSERT' THEN 'staff_account_created' ELSE 'staff_account_status_changed' END;
        target_role := NULL;
      ELSE
        target_user_id := NEW.user_id;
        actor_id := CASE WHEN TG_OP = 'INSERT' THEN NEW.assigned_by_user_id ELSE NEW.revoked_by_user_id END;
        action_name := CASE WHEN TG_OP = 'INSERT' THEN 'staff_role_assigned' ELSE 'staff_role_revoked' END;
        target_role := NEW.role_key;
      END IF;

      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, reason_code, occurred_at)
      VALUES
        (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
         actor_id, NULL,
         CASE action_name
           WHEN 'staff_account_created' THEN 'platform.staff_account_created'
           WHEN 'staff_account_status_changed' THEN 'platform.staff_account_status_changed'
           WHEN 'staff_role_assigned' THEN 'platform.staff_role_assigned'
           ELSE 'platform.staff_role_revoked'
         END,
         target_user_id::text || COALESCE(':' || target_role, ''),
         NULL,
         clock_timestamp());
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER platform_staff_account_update_guard
      BEFORE UPDATE ON public.platform_staff_accounts
      FOR EACH ROW EXECUTE FUNCTION public.reject_platform_staff_identity_mutation();

    CREATE TRIGGER platform_staff_assignment_update_guard
      BEFORE UPDATE ON public.platform_staff_role_assignments
      FOR EACH ROW EXECUTE FUNCTION public.reject_platform_staff_identity_mutation();

    CREATE FUNCTION public.revoke_platform_staff_sessions()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      target_user_id uuid;
    BEGIN
      target_user_id := NEW.user_id;
      UPDATE public.users
         SET session_security_generation = session_security_generation + 1
       WHERE id = target_user_id;
      UPDATE public.web_sessions
         SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
             refresh_attempt_id = NULL
       WHERE user_id = target_user_id
         AND (revoked_at IS NULL OR refresh_attempt_id IS NOT NULL);
      RETURN NEW;
    END;
    $function$;

    -- Create triggers while the migration runner still owns the trigger functions.
    CREATE TRIGGER platform_staff_account_session_revocation
      AFTER UPDATE OF status ON public.platform_staff_accounts
      FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
      EXECUTE FUNCTION public.revoke_platform_staff_sessions();

    CREATE TRIGGER platform_staff_assignment_session_revocation
      AFTER INSERT OR UPDATE OF revoked_at ON public.platform_staff_role_assignments
      FOR EACH ROW
      EXECUTE FUNCTION public.revoke_platform_staff_sessions();

    CREATE TRIGGER platform_staff_account_audit
      AFTER INSERT OR UPDATE OF status ON public.platform_staff_accounts
      FOR EACH ROW
      EXECUTE FUNCTION public.audit_platform_staff_security_change();

    CREATE TRIGGER platform_staff_assignment_audit
      AFTER INSERT OR UPDATE OF revoked_at ON public.platform_staff_role_assignments
      FOR EACH ROW
      EXECUTE FUNCTION public.audit_platform_staff_security_change();

    -- Lock down function execution before transferring ownership to the executor.
    REVOKE ALL ON FUNCTION public.reject_platform_staff_identity_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.audit_platform_staff_security_change() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.revoke_platform_staff_sessions() FROM PUBLIC;

    ALTER FUNCTION public.revoke_platform_staff_sessions() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.audit_platform_staff_security_change() OWNER TO infinyx_platform_finance_executor;

    -- Drop the executor's temporary schema CREATE grant only after all ownership transfers.
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;

    REVOKE ALL ON public.platform_staff_accounts,
      public.platform_roles, public.platform_role_permissions,
      public.platform_staff_role_assignments FROM PUBLIC;

    ALTER TABLE public.platform_staff_accounts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.platform_staff_accounts FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.platform_roles ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.platform_roles FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.platform_role_permissions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.platform_role_permissions FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.platform_staff_role_assignments ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.platform_staff_role_assignments FORCE ROW LEVEL SECURITY;

    -- Remove the explicit SET-enabled membership only after every schema/table
    -- operation is complete. PostgreSQL retains the creator's ADMIN-only membership;
    -- this privileged migration login must never be reused as an application role.
    REVOKE infinyx_platform_finance_executor FROM CURRENT_USER;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DO $rollback_guard$
    BEGIN
      RAISE EXCEPTION 'Migration 039 is a forward-only security boundary; rollback could restore tenant-level privilege escalation or invalidate staff-session guarantees';
    END;
    $rollback_guard$;
  `);
};
