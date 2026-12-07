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
      CONSTRAINT platform_staff_account_status_actor_check CHECK (
        (status_changed_by_user_id IS NULL AND status_changed_at IS NULL)
        OR (status_changed_by_user_id IS NOT NULL AND status_changed_at IS NOT NULL)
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
        CHECK (permission_key ~ '^platform\\.[a-z.]{3,88}$'),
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
      ('platform_access_admin', 'platform.finance.access.manage'),
      ('platform_security_auditor', 'platform.security.audit.read');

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
         CASE WHEN TG_TABLE_NAME = 'platform_staff_accounts' THEN 'platform.staff_account_status'
              WHEN TG_OP = 'INSERT' THEN 'platform.staff_role_assigned'
              ELSE 'platform.staff_role_revoked' END,
         target_user_id::text || COALESCE(':' || target_role, ''),
         CASE WHEN action_name = 'staff_account_status_changed' THEN 'policy_rejected' ELSE NULL END,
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

    DO $app_role$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app') THEN
        EXECUTE 'GRANT SELECT ON public.platform_staff_accounts, public.platform_roles, public.platform_role_permissions, public.platform_staff_role_assignments TO infinyx_app';
        EXECUTE 'CREATE POLICY platform_staff_accounts_read ON public.platform_staff_accounts FOR SELECT TO infinyx_app USING (true)';
        EXECUTE 'CREATE POLICY platform_roles_read ON public.platform_roles FOR SELECT TO infinyx_app USING (true)';
        EXECUTE 'CREATE POLICY platform_role_permissions_read ON public.platform_role_permissions FOR SELECT TO infinyx_app USING (true)';
        EXECUTE 'CREATE POLICY platform_staff_assignments_read ON public.platform_staff_role_assignments FOR SELECT TO infinyx_app USING (true)';
      END IF;
    END;
    $app_role$;

    REVOKE ALL ON FUNCTION public.reject_platform_staff_identity_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.audit_platform_staff_security_change() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.revoke_platform_staff_sessions() FROM PUBLIC;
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
