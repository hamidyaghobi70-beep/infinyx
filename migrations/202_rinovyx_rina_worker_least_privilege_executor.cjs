/**
 * Rina worker privilege boundary.
 *
 * The worker authenticates as rinovyx_rina_worker. Its SECURITY DEFINER
 * routines execute as a dedicated NOLOGIN/NOBYPASSRLS owner so session_user-
 * based RLS policies remain effective. The login receives only approved
 * source-registry column reads and EXECUTE on four worker-facing functions.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  DECLARE
    v_function_count integer;
  BEGIN
    SELECT count(*) INTO v_function_count
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN (
         'rinovyx_rina_worker_list_targets',
         'rinovyx_rina_worker_ingest_prospects',
         'reserve_rinovyx_rina_prospect_source_usage',
         'record_rinovyx_rina_prospect_source_result',
         'reserve_rinovyx_rina_prospect_source_usage_with_retry',
         'record_rinovyx_rina_prospect_source_result_with_retry'
       )
       AND p.prosecdef = true
       AND COALESCE(p.proconfig, ARRAY[]::text[]) @>
         ARRAY['search_path=pg_catalog, public','row_security=on']::text[];

    IF v_function_count <> 6 THEN
      RAISE EXCEPTION 'Rina worker SECURITY DEFINER routines are incomplete or not configured to enforce row security';
    END IF;
  END;
  $preflight$;

  DO $existing_role_membership_preflight$
  DECLARE
    v_existing_role_oids oid[];
  BEGIN
    SELECT array_agg(oid) INTO v_existing_role_oids
      FROM pg_catalog.pg_roles
     WHERE rolname IN ('infinyx_rina_worker_executor','rinovyx_rina_worker');

    IF v_existing_role_oids IS NOT NULL AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_auth_members m
       WHERE m.member = ANY(v_existing_role_oids)
          OR m.roleid = ANY(v_existing_role_oids)
    ) THEN
      RAISE EXCEPTION 'Pre-existing Rina worker or executor role memberships are not permitted';
    END IF;
  END;
  $existing_role_membership_preflight$;

  DO $roles$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rina_worker_executor'
    ) THEN
      EXECUTE 'CREATE ROLE infinyx_rina_worker_executor
        NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
        NOREPLICATION NOBYPASSRLS';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_rina_worker'
    ) THEN
      EXECUTE 'CREATE ROLE rinovyx_rina_worker
        LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
        NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2';
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = 'infinyx_rina_worker_executor'
         AND (rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR
              rolcreaterole OR rolreplication OR rolbypassrls)
    ) THEN
      RAISE EXCEPTION 'Rina executor role must remain NOLOGIN, NOINHERIT, non-superuser and NOBYPASSRLS';
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = 'rinovyx_rina_worker'
         AND (NOT rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR
              rolcreaterole OR rolreplication OR rolbypassrls OR rolconnlimit <> 2)
    ) THEN
      RAISE EXCEPTION 'Rina worker role must be a dedicated NOINHERIT, non-superuser, NOBYPASSRLS login with connection limit 2';
    END IF;

  END;
  $roles$;

  GRANT USAGE ON SCHEMA public
    TO infinyx_rina_worker_executor, rinovyx_rina_worker;

  DO $database_connect$
  BEGIN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO rinovyx_rina_worker', current_database());
  END;
  $database_connect$;

  -- The login can inspect only approved source-registry metadata. It receives
  -- no table-level privileges and no direct access to seller or prospect data.
  GRANT SELECT (
    source_key, enabled, health_state, allowed_modes, approval_reference,
    approval_expires_at, secret_reference_name, max_results_per_request,
    global_daily_request_limit, tenant_daily_request_limit, config_revision
  ) ON public.rinovyx_rina_prospect_sources
    TO rinovyx_rina_worker;

  -- RLS-protected seller preferences, product and tenant reads.
  GRANT SELECT (
    tenant_id, user_id, enabled, discovery_modes, updated_at, last_discovery_at
  ) ON public.rinovyx_rina_prospect_preferences
    TO infinyx_rina_worker_executor;
  GRANT UPDATE (last_discovery_at)
    ON public.rinovyx_rina_prospect_preferences
    TO infinyx_rina_worker_executor;

  GRANT SELECT (
    product_id, tenant_id, name, archived_at, updated_at,
    category_code, stock_quantity, availability_status
  ) ON public.products
    TO infinyx_rina_worker_executor;

  GRANT SELECT (id, name, business_description)
    ON public.tenants
    TO infinyx_rina_worker_executor;

  -- The tenants directory RLS policy also evaluates its user-membership
  -- subquery. The executor receives only the three columns needed by that
  -- policy; FORCE RLS still filters rows using the worker session context.
  GRANT SELECT (tenant_id, internal_user_id, status)
    ON public.tenant_memberships
    TO infinyx_rina_worker_executor;

  -- Lead upsert and its pending-row conflict guard.
  GRANT SELECT (
    lead_id, tenant_id, user_id, source, source_fingerprint,
    observed_at, review_state
  ) ON public.rinovyx_rina_leads
    TO infinyx_rina_worker_executor;
  GRANT INSERT (
    lead_id, tenant_id, user_id, source, source_fingerprint, public_url,
    observed_at, intent, category_match, seller_can_fulfil,
    explicit_business_contact_invitation, score, priority, reasons,
    review_state, expires_at
  ) ON public.rinovyx_rina_leads
    TO infinyx_rina_worker_executor;
  GRANT UPDATE (
    public_url, observed_at, intent, category_match, seller_can_fulfil,
    explicit_business_contact_invitation, score, priority, reasons,
    expires_at, updated_at
  ) ON public.rinovyx_rina_leads
    TO infinyx_rina_worker_executor;

  GRANT INSERT (
    event_id, tenant_id, user_id, lead_id, actor_user_id, event_type, metadata
  ) ON public.rinovyx_rina_lead_events
    TO infinyx_rina_worker_executor;

  -- Approved source and append-only quota usage ledger.
  GRANT SELECT (
    source_key, enabled, health_state, approval_expires_at, allowed_modes,
    global_daily_request_limit, tenant_daily_request_limit, max_results_per_request
  ) ON public.rinovyx_rina_prospect_sources
    TO infinyx_rina_worker_executor;
  -- FOR SHARE row locking requires UPDATE privilege on one source column.
  -- This executor is NOLOGIN and the worker login has no membership in it.
  GRANT UPDATE (source_key)
    ON public.rinovyx_rina_prospect_sources
    TO infinyx_rina_worker_executor;

  GRANT SELECT (
    source_key, tenant_id, request_id, discovery_mode, event_type, created_at
  ) ON public.rinovyx_rina_prospect_usage_events
    TO infinyx_rina_worker_executor;
  GRANT INSERT (
    event_id, source_key, tenant_id, request_id, discovery_mode, event_type, result_count
  ) ON public.rinovyx_rina_prospect_usage_events
    TO infinyx_rina_worker_executor;

  -- Retry/circuit state is protected by FORCE RLS and session_user policies.
  GRANT SELECT (
    source_key, tenant_id, subject_id, consecutive_failures,
    next_attempt_at, circuit_open_until, probe_lease_until, updated_at
  ) ON public.rinovyx_rina_prospect_source_retry_state
    TO infinyx_rina_worker_executor;
  GRANT INSERT (source_key, tenant_id, subject_id)
    ON public.rinovyx_rina_prospect_source_retry_state
    TO infinyx_rina_worker_executor;
  GRANT UPDATE (
    consecutive_failures, next_attempt_at, circuit_open_until,
    probe_lease_until, updated_at
  ) ON public.rinovyx_rina_prospect_source_retry_state
    TO infinyx_rina_worker_executor;

  -- Transfer function ownership while the migration identity is the owner.
  -- Membership and schema CREATE are temporary and removed before commit.
  -- PostgreSQL grants the creating CREATEROLE identity an administrative
  -- membership in newly created roles. Remove both bootstrap memberships;
  -- only the temporary executor membership below is needed for ownership transfer.
  -- Do not attempt to revoke the bootstrap-superuser ADMIN-only membership
  -- PostgreSQL 16+ creates for a CREATEROLE role. The worker boundary below
  -- explicitly permits only that non-SET/non-INHERIT grant.
  REVOKE rinovyx_rina_worker FROM CURRENT_USER;

  GRANT infinyx_rina_worker_executor TO CURRENT_USER
    WITH SET TRUE, INHERIT FALSE;
  GRANT CREATE ON SCHEMA public TO infinyx_rina_worker_executor;

  ALTER FUNCTION public.rinovyx_rina_worker_list_targets(integer)
    OWNER TO infinyx_rina_worker_executor;
  ALTER FUNCTION public.rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb)
    OWNER TO infinyx_rina_worker_executor;
  ALTER FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar, text, varchar, uuid)
    OWNER TO infinyx_rina_worker_executor;
  ALTER FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar, text, varchar, uuid, varchar, smallint)
    OWNER TO infinyx_rina_worker_executor;
  ALTER FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar, text, uuid, varchar, uuid)
    OWNER TO infinyx_rina_worker_executor;
  ALTER FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(varchar, text, uuid, varchar, uuid, varchar, smallint)
    OWNER TO infinyx_rina_worker_executor;

  -- All ACL changes are performed as the new function owner.
  SET ROLE infinyx_rina_worker_executor;

  REVOKE ALL ON FUNCTION public.rinovyx_rina_worker_list_targets(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar, text, varchar, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar, text, varchar, uuid, varchar, smallint) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar, text, uuid, varchar, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(varchar, text, uuid, varchar, uuid, varchar, smallint) FROM PUBLIC;

  DO $worker_acl$
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app') THEN
      REVOKE ALL ON FUNCTION public.rinovyx_rina_worker_list_targets(integer) FROM infinyx_app;
      REVOKE ALL ON FUNCTION public.rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb) FROM infinyx_app;
      REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar, text, varchar, uuid) FROM infinyx_app;
      REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar, text, varchar, uuid, varchar, smallint) FROM infinyx_app;
      REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar, text, uuid, varchar, uuid) FROM infinyx_app;
      REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(varchar, text, uuid, varchar, uuid, varchar, smallint) FROM infinyx_app;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_runtime') THEN
      REVOKE ALL ON FUNCTION public.rinovyx_rina_worker_list_targets(integer) FROM rinovyx_runtime;
      REVOKE ALL ON FUNCTION public.rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb) FROM rinovyx_runtime;
      REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar, text, varchar, uuid) FROM rinovyx_runtime;
      REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar, text, varchar, uuid, varchar, smallint) FROM rinovyx_runtime;
      REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar, text, uuid, varchar, uuid) FROM rinovyx_runtime;
      REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(varchar, text, uuid, varchar, uuid, varchar, smallint) FROM rinovyx_runtime;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_app') THEN
      REVOKE ALL ON FUNCTION public.rinovyx_rina_worker_list_targets(integer) FROM rinovyx_app;
      REVOKE ALL ON FUNCTION public.rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb) FROM rinovyx_app;
      REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar, text, varchar, uuid) FROM rinovyx_app;
      REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar, text, varchar, uuid, varchar, smallint) FROM rinovyx_app;
      REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar, text, uuid, varchar, uuid) FROM rinovyx_app;
      REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(varchar, text, uuid, varchar, uuid, varchar, smallint) FROM rinovyx_app;
    END IF;

    GRANT EXECUTE ON FUNCTION public.rinovyx_rina_worker_list_targets(integer)
      TO rinovyx_rina_worker;
    GRANT EXECUTE ON FUNCTION public.rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb)
      TO rinovyx_rina_worker;
    GRANT EXECUTE ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar, text, uuid, varchar, uuid)
      TO rinovyx_rina_worker;
    GRANT EXECUTE ON FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(varchar, text, uuid, varchar, uuid, varchar, smallint)
      TO rinovyx_rina_worker;

    -- The base quota routines are internal; only retry wrappers are callable.
    REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar, text, varchar, uuid)
      FROM rinovyx_rina_worker;
    REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar, text, varchar, uuid, varchar, smallint)
      FROM rinovyx_rina_worker;
  END;
  $worker_acl$;

  DO $worker_boundary$
  DECLARE
    v_worker_memberships text;
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = 'rinovyx_rina_worker'
         AND (NOT rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR
              rolcreaterole OR rolreplication OR rolbypassrls OR rolconnlimit <> 2)
    ) OR has_schema_privilege('rinovyx_rina_worker','public','CREATE') THEN
      RAISE EXCEPTION 'Rina worker login role escaped its restricted role attributes';
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p
       WHERE p.oid IN (
         'public.rinovyx_rina_worker_list_targets(integer)'::regprocedure,
         'public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)'::regprocedure,
         'public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid)'::regprocedure,
         'public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint)'::regprocedure,
         'public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)'::regprocedure,
         'public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)'::regprocedure
       )
       AND (pg_catalog.pg_get_userbyid(p.proowner) <> 'infinyx_rina_worker_executor'
         OR p.prosecdef IS DISTINCT FROM true
         OR NOT (COALESCE(p.proconfig, ARRAY[]::text[]) @>
           ARRAY['search_path=pg_catalog, public','row_security=on']::text[]))
    ) THEN
      RAISE EXCEPTION 'All Rina SECURITY DEFINER routines must be owned by the dedicated NOBYPASSRLS executor';
    END IF;

    IF NOT has_database_privilege('rinovyx_rina_worker', current_database(), 'CONNECT') THEN
      RAISE EXCEPTION 'Rina worker login is missing CONNECT on the application database';
    END IF;

    IF NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','source_key','SELECT')
       OR NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','enabled','SELECT')
       OR NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','health_state','SELECT')
       OR NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','allowed_modes','SELECT')
       OR NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','approval_reference','SELECT')
       OR NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','approval_expires_at','SELECT')
       OR NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','secret_reference_name','SELECT')
       OR NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','max_results_per_request','SELECT')
       OR NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','global_daily_request_limit','SELECT')
       OR NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','tenant_daily_request_limit','SELECT')
       OR NOT has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','config_revision','SELECT') THEN
      RAISE EXCEPTION 'Rina worker source registry column grants are incomplete';
    END IF;

    -- PostgreSQL 16+ creates an ADMIN-only membership from the bootstrap
    -- superuser to a CREATEROLE role's newly created role. The CREATEROLE
    -- login cannot revoke that bootstrap grant. Permit only that exact
    -- non-SET/non-INHERIT administrative row; every other membership fails.
    SELECT string_agg(
      format('member=%s role=%s grantor=%s admin=%s set=%s inherit=%s',
        pg_catalog.pg_get_userbyid(m.member),
        pg_catalog.pg_get_userbyid(m.roleid),
        pg_catalog.pg_get_userbyid(m.grantor),
        m.admin_option, m.set_option, m.inherit_option
      ),
      '; '
    ) INTO v_worker_memberships
    FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles grantor_role ON grantor_role.oid = m.grantor
    WHERE (
      m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_rina_worker')
      OR m.roleid = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_rina_worker')
    )
      AND NOT (
        m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = session_user)
        AND m.roleid = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_rina_worker')
        AND m.admin_option = true
        AND m.set_option = false
        AND m.inherit_option = false
        AND grantor_role.rolsuper = true
      );

    IF v_worker_memberships IS NOT NULL THEN
      RAISE EXCEPTION 'Rina worker login must not inherit or grant any role membership: %', v_worker_memberships;
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
         AND (has_table_privilege('rinovyx_rina_worker', c.oid, 'SELECT')
           OR has_table_privilege('rinovyx_rina_worker', c.oid, 'INSERT')
           OR has_table_privilege('rinovyx_rina_worker', c.oid, 'UPDATE')
           OR has_table_privilege('rinovyx_rina_worker', c.oid, 'DELETE')
           OR has_table_privilege('rinovyx_rina_worker', c.oid, 'TRUNCATE')
           OR has_table_privilege('rinovyx_rina_worker', c.oid, 'REFERENCES')
           OR has_table_privilege('rinovyx_rina_worker', c.oid, 'TRIGGER'))
    ) THEN
      RAISE EXCEPTION 'Rina worker must not receive table-level privileges';
    END IF;

    IF EXISTS (
      SELECT 1
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
       WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
         AND a.attnum > 0 AND NOT a.attisdropped
         AND (
           (has_column_privilege('rinovyx_rina_worker', c.oid, a.attnum, 'SELECT')
             AND NOT (c.relname = 'rinovyx_rina_prospect_sources'
               AND a.attname IN ('source_key','enabled','health_state','allowed_modes',
                 'approval_reference','approval_expires_at','secret_reference_name',
                 'max_results_per_request','global_daily_request_limit',
                 'tenant_daily_request_limit','config_revision')))
           OR has_column_privilege('rinovyx_rina_worker', c.oid, a.attnum, 'INSERT')
           OR has_column_privilege('rinovyx_rina_worker', c.oid, a.attnum, 'UPDATE')
           OR has_column_privilege('rinovyx_rina_worker', c.oid, a.attnum, 'REFERENCES')
         )
    ) THEN
      RAISE EXCEPTION 'Rina worker has unexpected column privileges outside approved source metadata';
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'S'
         AND (has_sequence_privilege('rinovyx_rina_worker', c.oid, 'USAGE')
           OR has_sequence_privilege('rinovyx_rina_worker', c.oid, 'SELECT')
           OR has_sequence_privilege('rinovyx_rina_worker', c.oid, 'UPDATE'))
    ) THEN
      RAISE EXCEPTION 'Rina worker must not receive sequence privileges';
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.prosecdef
         AND has_function_privilege('rinovyx_rina_worker', p.oid, 'EXECUTE')
         AND p.oid NOT IN (
           'public.rinovyx_rina_worker_list_targets(integer)'::regprocedure,
           'public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)'::regprocedure,
           'public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)'::regprocedure,
           'public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)'::regprocedure
         )
    ) THEN
      RAISE EXCEPTION 'Rina worker can execute an unexpected SECURITY DEFINER routine';
    END IF;
  END;
  $worker_boundary$;

  COMMENT ON FUNCTION public.rinovyx_rina_worker_list_targets(integer)
    IS 'Rina worker API. Owned by a dedicated NOLOGIN/NOBYPASSRLS executor; row-level policies use the authenticated worker session_user.';
  COMMENT ON FUNCTION public.rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb)
    IS 'Rina worker API. Owned by a dedicated NOLOGIN/NOBYPASSRLS executor; row-level policies use the authenticated worker session_user.';
  COMMENT ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar, text, varchar, uuid)
    IS 'Internal Rina quota routine. Not executable by the worker login; invoked only by its retry wrapper.';
  COMMENT ON FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar, text, varchar, uuid, varchar, smallint)
    IS 'Internal Rina quota routine. Not executable by the worker login; invoked only by its retry wrapper.';
  COMMENT ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar, text, uuid, varchar, uuid)
    IS 'Rina worker quota API. Owned by a dedicated NOLOGIN/NOBYPASSRLS executor and executable only by rinovyx_rina_worker.';
  COMMENT ON FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(varchar, text, uuid, varchar, uuid, varchar, smallint)
    IS 'Rina worker outcome API. Owned by a dedicated NOLOGIN/NOBYPASSRLS executor and executable only by rinovyx_rina_worker.';

  RESET ROLE;

  REVOKE CREATE ON SCHEMA public FROM infinyx_rina_worker_executor;
  REVOKE SET OPTION FOR infinyx_rina_worker_executor FROM CURRENT_USER;
  -- Remove the temporary membership granted by the migration role itself;
  -- the separate bootstrap-superuser ADMIN-only row is not revocable here.
  REVOKE infinyx_rina_worker_executor FROM CURRENT_USER;

  DO $final_role_boundary$
  BEGIN
    -- As above, allow only the bootstrap-superuser ADMIN-only membership
    -- from the migration session to the executor role. It grants neither
    -- role inheritance nor SET ROLE and cannot be revoked by the migrator.
    IF EXISTS (
      SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles grantor_role ON grantor_role.oid = m.grantor
       WHERE (
         m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rina_worker_executor')
         OR m.roleid = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rina_worker_executor')
       )
         AND NOT (
           m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = session_user)
           AND m.roleid = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rina_worker_executor')
           AND m.admin_option = true
           AND m.set_option = false
           AND m.inherit_option = false
           AND grantor_role.rolsuper = true
         )
    ) THEN
      RAISE EXCEPTION 'Rina executor role has an unexpected role membership';
    END IF;
  END;
  $final_role_boundary$;
`);

exports.down = () => {
  throw new Error('Migration 202 is forward-only: Rina worker execution must remain isolated behind the dedicated NOBYPASSRLS owner and worker login.');
};
