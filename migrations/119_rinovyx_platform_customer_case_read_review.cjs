exports.shorthands = undefined;

/**
 * Adds a read-only platform customer-case review capability.
 * It deliberately does not adjudicate cases or mutate delivery/financial state.
 */
exports.up = pgm => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_platform_case_reader') THEN
        RAISE EXCEPTION 'Platform case reader role already exists; refusing to adopt unknown privileges';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'rinovyx_public_order_cases'
           AND column_name = 'case_id' AND data_type = 'uuid'
      ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'rinovyx_public_order_case_events'
           AND column_name = 'event_id' AND data_type = 'uuid'
      ) OR to_regclass('public.platform_staff_accounts') IS NULL
         OR to_regclass('public.platform_staff_role_assignments') IS NULL
         OR to_regclass('public.platform_role_permissions') IS NULL
         OR to_regclass('public.user_account_security') IS NULL
         OR to_regclass('public.security_audit_events') IS NULL THEN
        RAISE EXCEPTION 'Platform authorization, customer case, or audit foundation is missing';
      END IF;
    END;
    $preflight$;

    INSERT INTO public.platform_roles (role_key, description)
    VALUES ('platform_case_reviewer', 'Read-only access to structured customer case records and event history');
    INSERT INTO public.platform_role_permissions (role_key, permission_key)
    VALUES ('platform_case_reviewer', 'platform.customer.case.read');

    DO $role$
    BEGIN
      EXECUTE 'CREATE ROLE infinyx_platform_case_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS';
    END;
    $role$;

    GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_case_reader;
    GRANT SELECT (user_id, status)
      ON public.platform_staff_accounts TO infinyx_platform_case_reader;
    GRANT SELECT (user_id, role_key, revoked_at)
      ON public.platform_staff_role_assignments TO infinyx_platform_case_reader;
    GRANT SELECT (role_key, permission_key)
      ON public.platform_role_permissions TO infinyx_platform_case_reader;
    GRANT SELECT (user_id, status)
      ON public.user_account_security TO infinyx_platform_case_reader;
    GRANT SELECT (case_id, tenant_id, order_id, case_type, reason_code, state,
      seller_response_code, buyer_response_code, submitted_at, updated_at, closed_at)
      ON public.rinovyx_public_order_cases TO infinyx_platform_case_reader;
    GRANT SELECT (event_id, tenant_id, case_id, actor_kind, event_code, occurred_at)
      ON public.rinovyx_public_order_case_events TO infinyx_platform_case_reader;
    GRANT INSERT (event_id, event_type, outcome, correlation_id, actor_user_id,
      tenant_id, resource_type, resource_id, reason_code, occurred_at)
      ON public.security_audit_events TO infinyx_platform_case_reader;

    -- Create the SECURITY DEFINER readers under their dedicated owner role.
    -- The migration login receives SET only for this bounded block.
    GRANT infinyx_platform_case_reader TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
    SET LOCAL ROLE infinyx_platform_case_reader;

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
           'platform.customer.case.read'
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

    CREATE FUNCTION public.platform_list_customer_cases(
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
      result jsonb;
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
              AND permission.permission_key = 'platform.customer.case.read'
         ) THEN
        RAISE EXCEPTION 'Platform customer case read denied or invalid request' USING ERRCODE = '42501';
      END IF;

      SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
          'caseId', selected.case_id,
          'tenantId', selected.tenant_id,
          'orderId', selected.order_id,
          'caseType', selected.case_type,
          'reasonCode', selected.reason_code,
          'state', selected.state,
          'sellerResponseCode', selected.seller_response_code,
          'buyerResponseCode', selected.buyer_response_code,
          'submittedAt', selected.submitted_at,
          'updatedAt', selected.updated_at,
          'closedAt', selected.closed_at
        ) ORDER BY selected.submitted_at DESC, selected.case_id DESC
      ), '[]'::jsonb)
        INTO result
        FROM (
          SELECT case_id, tenant_id, order_id, case_type, reason_code, state,
                 seller_response_code, buyer_response_code, submitted_at, updated_at, closed_at
            FROM public.rinovyx_public_order_cases
           ORDER BY submitted_at DESC, case_id DESC
           LIMIT p_limit
        ) selected;

      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, reason_code, occurred_at)
      VALUES
        (gen_random_uuid(), 'privileged.action', 'succeeded', p_correlation_id,
         p_actor_user_id, NULL, 'platform.customer_case.queue', 'queue', NULL, clock_timestamp());

      RETURN jsonb_build_object('cases', result);
    END;
    $function$;

    CREATE FUNCTION public.platform_get_customer_case(
      p_actor_user_id uuid,
      p_case_id uuid,
      p_correlation_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_case_id IS NULL OR p_correlation_id IS NULL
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
              AND permission.permission_key = 'platform.customer.case.read'
         ) THEN
        RAISE EXCEPTION 'Platform customer case read denied or invalid request' USING ERRCODE = '42501';
      END IF;

      SELECT jsonb_build_object(
        'caseId', cases.case_id,
        'tenantId', cases.tenant_id,
        'orderId', cases.order_id,
        'caseType', cases.case_type,
        'reasonCode', cases.reason_code,
        'state', cases.state,
        'sellerResponseCode', cases.seller_response_code,
        'buyerResponseCode', cases.buyer_response_code,
        'submittedAt', cases.submitted_at,
        'updatedAt', cases.updated_at,
        'closedAt', cases.closed_at,
        'historyTruncated', (
          SELECT count(*) > 500
            FROM public.rinovyx_public_order_case_events events
           WHERE events.tenant_id = cases.tenant_id AND events.case_id = cases.case_id
        ),
        'history', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'actor', bounded_events.actor_kind,
            'event', bounded_events.event_code,
            'occurredAt', bounded_events.occurred_at
          ) ORDER BY bounded_events.occurred_at, bounded_events.event_id)
          FROM (
            SELECT event_id, actor_kind, event_code, occurred_at
              FROM public.rinovyx_public_order_case_events events
             WHERE events.tenant_id = cases.tenant_id AND events.case_id = cases.case_id
             ORDER BY events.occurred_at DESC, events.event_id DESC
             LIMIT 500
          ) bounded_events
        ), '[]'::jsonb)
      )
        INTO result
        FROM public.rinovyx_public_order_cases cases
       WHERE cases.case_id = p_case_id;

      IF result IS NOT NULL THEN
        INSERT INTO public.security_audit_events
          (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
           resource_type, resource_id, reason_code, occurred_at)
        VALUES
          (gen_random_uuid(), 'privileged.action', 'succeeded', p_correlation_id,
           p_actor_user_id, NULL, 'platform.customer_case.detail', p_case_id::text, NULL, clock_timestamp());
      END IF;
      RETURN result;
    END;
    $function$;

    ALTER FUNCTION public.platform_list_customer_cases(uuid, integer, uuid) OWNER TO infinyx_platform_case_reader;
    ALTER FUNCTION public.platform_get_customer_case(uuid, uuid, uuid) OWNER TO infinyx_platform_case_reader;
    RESET ROLE;
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_case_reader;
    REVOKE SET OPTION FOR infinyx_platform_case_reader FROM CURRENT_USER;
    REVOKE ALL ON FUNCTION public.platform_list_customer_cases(uuid, integer, uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_get_customer_case(uuid, uuid, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.platform_list_customer_cases(uuid, integer, uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_customer_case(uuid, uuid, uuid) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 119 is forward-only to preserve platform authorization and audit history.');
};
