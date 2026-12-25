exports.shorthands = undefined;

/**
 * Durable, recipient-scoped platform notifications for trusted RINOVYX
 * deposit verification. The AFTER INSERT trigger shares the ledger transaction.
 * No application session can write or directly read the notification table.
 */
exports.up = pgm => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      IF to_regclass('public.rinovyx_platform_purchase_notifications') IS NOT NULL
         OR EXISTS (
           SELECT 1 FROM pg_catalog.pg_roles
            WHERE rolname IN (
              'infinyx_platform_notification_writer',
              'infinyx_platform_notification_reader'
            )
         ) THEN
        RAISE EXCEPTION 'Platform notification objects already exist; refusing unknown schema or roles';
      END IF;
      IF to_regclass('public.rinovyx_deposit_ledger_events') IS NULL
         OR to_regclass('public.rinovyx_deposit_order_snapshots') IS NULL
         OR to_regclass('public.platform_staff_accounts') IS NULL
         OR to_regclass('public.platform_staff_role_assignments') IS NULL
         OR to_regclass('public.platform_role_permissions') IS NULL
         OR to_regclass('public.platform_roles') IS NULL
         OR to_regclass('public.user_account_security') IS NULL
         OR to_regclass('public.security_audit_events') IS NULL
         OR to_regprocedure('public.platform_record_authorization_denial(uuid,text,text)') IS NULL THEN
        RAISE EXCEPTION 'Required RINOVYX deposit, platform authorization, or audit foundation is missing';
      END IF;
      IF (
        SELECT count(*) FROM public.platform_roles
         WHERE role_key IN (
           'platform_finance_viewer',
           'platform_finance_verifier',
           'platform_finance_reviewer'
         )
      ) <> 3 THEN
        RAISE EXCEPTION 'Expected finance platform roles are missing; refusing to install notifications without recipients';
      END IF;
    END;
    $preflight$;

    INSERT INTO public.platform_role_permissions (role_key, permission_key)
    SELECT role_key, 'platform.purchase.notification.read'
      FROM public.platform_roles
     WHERE role_key IN (
       'platform_finance_viewer',
       'platform_finance_verifier',
       'platform_finance_reviewer'
     )
    ON CONFLICT DO NOTHING;

    GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
    GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
    SET LOCAL ROLE infinyx_platform_finance_executor;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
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
           'platform.security.audit.read',
           'platform.customer.case.read',
           'platform.purchase.notification.read'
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

    RESET ROLE;
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;
    REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER;

    CREATE TABLE public.rinovyx_platform_purchase_notifications (
      notification_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      source_event_id uuid NOT NULL
        REFERENCES public.rinovyx_deposit_ledger_events(event_id) ON DELETE RESTRICT,
      recipient_user_id uuid NOT NULL
        REFERENCES public.platform_staff_accounts(user_id) ON DELETE RESTRICT,
      notification_type varchar(64) NOT NULL DEFAULT 'rinovyx.deposit.verified'
        CHECK (notification_type = 'rinovyx.deposit.verified'),
      schema_version smallint NOT NULL DEFAULT 1 CHECK (schema_version = 1),
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      deposit_amount_minor_units bigint NOT NULL CHECK (deposit_amount_minor_units > 0),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      verified_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      read_at timestamptz,
      CONSTRAINT rinovyx_platform_purchase_notification_source_recipient_unique
        UNIQUE (source_event_id, recipient_user_id),
      CONSTRAINT rinovyx_platform_purchase_notification_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_platform_purchase_notification_event_identity_unique
        UNIQUE (notification_id, recipient_user_id)
    );

    CREATE INDEX rinovyx_platform_purchase_notifications_recipient_feed_idx
      ON public.rinovyx_platform_purchase_notifications
         (recipient_user_id, created_at DESC, notification_id DESC);
    CREATE INDEX rinovyx_platform_purchase_notifications_unread_idx
      ON public.rinovyx_platform_purchase_notifications
         (recipient_user_id, created_at DESC)
      WHERE read_at IS NULL;

    ALTER TABLE public.rinovyx_platform_purchase_notifications ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_platform_purchase_notifications FORCE ROW LEVEL SECURITY;
    REVOKE ALL ON public.rinovyx_platform_purchase_notifications FROM PUBLIC, infinyx_app;

    DO $roles$
    BEGIN
      EXECUTE 'CREATE ROLE infinyx_platform_notification_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS';
      EXECUTE 'CREATE ROLE infinyx_platform_notification_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS';
    END;
    $roles$;

    GRANT USAGE, CREATE ON SCHEMA public
      TO infinyx_platform_notification_writer, infinyx_platform_notification_reader;

    GRANT SELECT (tenant_id, order_id, deposit_minor_units, currency_code)
      ON public.rinovyx_deposit_order_snapshots
      TO infinyx_platform_notification_writer;
    GRANT SELECT (user_id, status)
      ON public.platform_staff_accounts, public.user_account_security
      TO infinyx_platform_notification_writer;
    GRANT SELECT (user_id, role_key, revoked_at)
      ON public.platform_staff_role_assignments
      TO infinyx_platform_notification_writer;
    GRANT SELECT (role_key, permission_key)
      ON public.platform_role_permissions
      TO infinyx_platform_notification_writer;
    GRANT INSERT (notification_id, source_event_id, recipient_user_id, tenant_id,
      order_id, deposit_amount_minor_units, currency_code, verified_at, created_at)
      ON public.rinovyx_platform_purchase_notifications
      TO infinyx_platform_notification_writer;

    GRANT SELECT (notification_id, source_event_id, recipient_user_id, notification_type,
      schema_version, tenant_id, order_id, deposit_amount_minor_units, currency_code,
      verified_at, created_at, read_at)
      ON public.rinovyx_platform_purchase_notifications
      TO infinyx_platform_notification_reader;
    GRANT UPDATE (read_at)
      ON public.rinovyx_platform_purchase_notifications
      TO infinyx_platform_notification_reader;
    GRANT SELECT (user_id, status)
      ON public.platform_staff_accounts, public.user_account_security
      TO infinyx_platform_notification_reader;
    GRANT SELECT (user_id, role_key, revoked_at)
      ON public.platform_staff_role_assignments
      TO infinyx_platform_notification_reader;
    GRANT SELECT (role_key, permission_key)
      ON public.platform_role_permissions
      TO infinyx_platform_notification_reader;
    GRANT INSERT (event_id, event_type, outcome, correlation_id, actor_user_id,
      tenant_id, resource_type, resource_id, reason_code, occurred_at)
      ON public.security_audit_events
      TO infinyx_platform_notification_reader;

    -- Function ownership is established by creating each SECURITY DEFINER
    -- function under its dedicated NOLOGIN owner, not by an unrestricted owner transfer.
    -- The migration login's SET option is revoked immediately after each bounded block.
    GRANT infinyx_platform_notification_writer TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
    SET LOCAL ROLE infinyx_platform_notification_writer;

    CREATE FUNCTION public.create_rinovyx_platform_purchase_notifications()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      deposit_snapshot record;
    BEGIN
      IF NEW.event_type <> 'deposit_verified' THEN
        RETURN NEW;
      END IF;

      SELECT snapshot.tenant_id, snapshot.order_id,
             snapshot.deposit_minor_units, snapshot.currency_code
        INTO deposit_snapshot
        FROM public.rinovyx_deposit_order_snapshots snapshot
       WHERE snapshot.tenant_id = NEW.tenant_id
         AND snapshot.order_id = NEW.order_id;

      IF NOT FOUND
         OR deposit_snapshot.deposit_minor_units <> NEW.amount_minor_units THEN
        RAISE EXCEPTION 'Verified deposit notification source does not match immutable order snapshot'
          USING ERRCODE = '23514';
      END IF;

      INSERT INTO public.rinovyx_platform_purchase_notifications (
        source_event_id, recipient_user_id, tenant_id, order_id,
        deposit_amount_minor_units, currency_code, verified_at
      )
      SELECT NEW.event_id, staff.user_id, NEW.tenant_id, NEW.order_id,
             NEW.amount_minor_units, deposit_snapshot.currency_code, NEW.occurred_at
        FROM public.platform_staff_accounts staff
        JOIN public.user_account_security account
          ON account.user_id = staff.user_id
        JOIN public.platform_staff_role_assignments assignment
          ON assignment.user_id = staff.user_id
         AND assignment.revoked_at IS NULL
        JOIN public.platform_role_permissions permission
          ON permission.role_key = assignment.role_key
         AND permission.permission_key = 'platform.purchase.notification.read'
       WHERE staff.status = 'active'
         AND account.status = 'active'
      ON CONFLICT (source_event_id, recipient_user_id) DO NOTHING;

      RETURN NEW;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.create_rinovyx_platform_purchase_notifications() FROM PUBLIC, infinyx_app;
    -- PostgreSQL requires the trigger creator to have EXECUTE on its trigger
    -- function. Grant it only to this migration login for trigger installation.
    GRANT EXECUTE ON FUNCTION public.create_rinovyx_platform_purchase_notifications() TO SESSION_USER;
    RESET ROLE;

    CREATE TRIGGER rinovyx_platform_purchase_notification_after_verified_deposit
      AFTER INSERT ON public.rinovyx_deposit_ledger_events
      FOR EACH ROW
      WHEN (NEW.event_type = 'deposit_verified')
      EXECUTE FUNCTION public.create_rinovyx_platform_purchase_notifications();

    SET LOCAL ROLE infinyx_platform_notification_writer;
    REVOKE EXECUTE ON FUNCTION public.create_rinovyx_platform_purchase_notifications() FROM SESSION_USER;
    RESET ROLE;
    REVOKE SET OPTION FOR infinyx_platform_notification_writer FROM CURRENT_USER;

    GRANT infinyx_platform_notification_reader TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
    SET LOCAL ROLE infinyx_platform_notification_reader;

    CREATE FUNCTION public.platform_list_purchase_notifications(
      p_actor_user_id uuid,
      p_limit integer,
      p_correlation_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      notifications jsonb;
      unread_count bigint;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_correlation_id IS NULL
         OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100
         OR NOT EXISTS (
           SELECT 1
             FROM public.platform_staff_accounts staff
             JOIN public.user_account_security account ON account.user_id = staff.user_id
             JOIN public.platform_staff_role_assignments assignment
               ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
             JOIN public.platform_role_permissions permission
               ON permission.role_key = assignment.role_key
            WHERE staff.user_id = p_actor_user_id
              AND staff.status = 'active'
              AND account.status = 'active'
              AND permission.permission_key = 'platform.purchase.notification.read'
         ) THEN
        RAISE EXCEPTION 'Platform purchase notification read denied or invalid request'
          USING ERRCODE = '42501';
      END IF;

      SELECT count(*) INTO unread_count
        FROM public.rinovyx_platform_purchase_notifications notification
       WHERE notification.recipient_user_id = p_actor_user_id
         AND notification.read_at IS NULL;

      SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
          'notificationId', selected.notification_id,
          'sourceEventId', selected.source_event_id,
          'type', selected.notification_type,
          'schemaVersion', selected.schema_version,
          'tenantId', selected.tenant_id,
          'orderId', selected.order_id,
          'depositAmountMinorUnits', selected.deposit_amount_minor_units,
          'currencyCode', selected.currency_code,
          'verifiedAt', selected.verified_at,
          'createdAt', selected.created_at,
          'readAt', selected.read_at
        ) ORDER BY selected.created_at DESC, selected.notification_id DESC
      ), '[]'::jsonb)
        INTO notifications
        FROM (
          SELECT notification_id, source_event_id, notification_type, schema_version,
                 tenant_id, order_id, deposit_amount_minor_units, currency_code,
                 verified_at, created_at, read_at
            FROM public.rinovyx_platform_purchase_notifications
           WHERE recipient_user_id = p_actor_user_id
           ORDER BY created_at DESC, notification_id DESC
           LIMIT p_limit
        ) selected;

      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, reason_code, occurred_at)
      VALUES
        (gen_random_uuid(), 'privileged.action', 'succeeded', p_correlation_id,
         p_actor_user_id, NULL, 'platform.purchase_notifications.queue', 'queue', NULL, clock_timestamp());

      RETURN jsonb_build_object(
        'notifications', notifications,
        'unreadCount', unread_count
      );
    END;
    $function$;

    CREATE FUNCTION public.platform_mark_purchase_notification_read(
      p_actor_user_id uuid,
      p_notification_id uuid,
      p_correlation_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      changed record;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_notification_id IS NULL OR p_correlation_id IS NULL
         OR NOT EXISTS (
           SELECT 1
             FROM public.platform_staff_accounts staff
             JOIN public.user_account_security account ON account.user_id = staff.user_id
             JOIN public.platform_staff_role_assignments assignment
               ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
             JOIN public.platform_role_permissions permission
               ON permission.role_key = assignment.role_key
            WHERE staff.user_id = p_actor_user_id
              AND staff.status = 'active'
              AND account.status = 'active'
              AND permission.permission_key = 'platform.purchase.notification.read'
         ) THEN
        RAISE EXCEPTION 'Platform purchase notification update denied or invalid request'
          USING ERRCODE = '42501';
      END IF;

      UPDATE public.rinovyx_platform_purchase_notifications
         SET read_at = COALESCE(read_at, clock_timestamp())
       WHERE notification_id = p_notification_id
         AND recipient_user_id = p_actor_user_id
      RETURNING read_at INTO changed;

      IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'not_found');
      END IF;

      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, reason_code, occurred_at)
      VALUES
        (gen_random_uuid(), 'privileged.action', 'succeeded', p_correlation_id,
         p_actor_user_id, NULL, 'platform.purchase_notification.read',
         p_notification_id::text, NULL, clock_timestamp());

      RETURN jsonb_build_object('status', 'read', 'readAt', changed.read_at);
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.platform_list_purchase_notifications(uuid, integer, uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_mark_purchase_notification_read(uuid, uuid, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.platform_list_purchase_notifications(uuid, integer, uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_mark_purchase_notification_read(uuid, uuid, uuid) TO infinyx_app;
    RESET ROLE;
    REVOKE SET OPTION FOR infinyx_platform_notification_reader FROM CURRENT_USER;

    REVOKE CREATE ON SCHEMA public
      FROM infinyx_platform_notification_writer, infinyx_platform_notification_reader;
  `);
};

exports.down = () => {
  throw new Error('Migration 123 is forward-only to preserve platform notification and audit history.');
};
