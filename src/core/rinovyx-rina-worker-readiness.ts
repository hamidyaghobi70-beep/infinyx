interface QueryResultLike {
  rows: unknown[];
}

export interface RinaWorkerReadinessQueryPort {
  query(queryText: string): Promise<QueryResultLike>;
}

interface RinaWorkerReadinessRow {
  role_name: string;
  can_connect: boolean;
  worker_role_safe: boolean;
  worker_no_schema_create: boolean;
  worker_no_role_memberships: boolean;
  worker_no_table_privileges: boolean;
  worker_no_unexpected_column_privileges: boolean;
  worker_no_sequence_privileges: boolean;
  worker_source_registry_columns: boolean;
  executor_role_safe: boolean;
  executor_no_schema_create: boolean;
  executor_no_role_memberships: boolean;
  function_owners_safe: boolean;
  has_target_function: boolean;
  has_ingest_function: boolean;
  has_base_reserve_function: boolean;
  has_base_outcome_function: boolean;
  has_reserve_function: boolean;
  has_outcome_function: boolean;
  can_execute_target: boolean;
  can_execute_ingest: boolean;
  can_execute_reserve: boolean;
  can_execute_outcome: boolean;
  cannot_execute_base_reserve: boolean;
  cannot_execute_base_outcome: boolean;
  no_unexpected_security_definer_execute: boolean;
}

export async function assertRinaWorkerDatabaseReadiness(
  pool: RinaWorkerReadinessQueryPort
): Promise<void> {
  const result = await pool.query(`
    SELECT current_user AS role_name,
      pg_catalog.has_database_privilege(current_user, pg_catalog.current_database(), 'CONNECT') AS can_connect,
      EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles r
         WHERE r.rolname = current_user AND r.rolcanlogin
           AND NOT r.rolinherit AND NOT r.rolsuper AND NOT r.rolcreatedb
           AND NOT r.rolcreaterole AND NOT r.rolreplication
           AND NOT r.rolbypassrls AND r.rolconnlimit = 2
      ) AS worker_role_safe,
      NOT pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE') AS worker_no_schema_create,
      NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_auth_members m
         WHERE m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)
            OR m.roleid = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)
      ) AS worker_no_role_memberships,
      NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
           AND (pg_catalog.has_table_privilege(current_user, c.oid, 'SELECT')
             OR pg_catalog.has_table_privilege(current_user, c.oid, 'INSERT')
             OR pg_catalog.has_table_privilege(current_user, c.oid, 'UPDATE')
             OR pg_catalog.has_table_privilege(current_user, c.oid, 'DELETE')
             OR pg_catalog.has_table_privilege(current_user, c.oid, 'TRUNCATE')
             OR pg_catalog.has_table_privilege(current_user, c.oid, 'REFERENCES')
             OR pg_catalog.has_table_privilege(current_user, c.oid, 'TRIGGER'))
      ) AS worker_no_table_privileges,
      NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
         WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
           AND a.attnum > 0 AND NOT a.attisdropped
           AND (
             (pg_catalog.has_column_privilege(current_user, c.oid, a.attnum, 'SELECT')
               AND NOT (c.relname = 'rinovyx_rina_prospect_sources'
                 AND a.attname IN ('source_key','enabled','health_state','allowed_modes',
                   'approval_reference','approval_expires_at','secret_reference_name',
                   'max_results_per_request','global_daily_request_limit',
                   'tenant_daily_request_limit','config_revision')))
             OR pg_catalog.has_column_privilege(current_user, c.oid, a.attnum, 'INSERT')
             OR pg_catalog.has_column_privilege(current_user, c.oid, a.attnum, 'UPDATE')
             OR pg_catalog.has_column_privilege(current_user, c.oid, a.attnum, 'REFERENCES')
           )
      ) AS worker_no_unexpected_column_privileges,
      NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'S'
           AND (pg_catalog.has_sequence_privilege(current_user, c.oid, 'USAGE')
             OR pg_catalog.has_sequence_privilege(current_user, c.oid, 'SELECT')
             OR pg_catalog.has_sequence_privilege(current_user, c.oid, 'UPDATE'))
      ) AS worker_no_sequence_privileges,
      (
        pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'source_key', 'SELECT')
        AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'enabled', 'SELECT')
        AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'health_state', 'SELECT')
        AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'allowed_modes', 'SELECT')
        AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'approval_reference', 'SELECT')
        AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'approval_expires_at', 'SELECT')
        AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'secret_reference_name', 'SELECT')
        AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'max_results_per_request', 'SELECT')
        AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'global_daily_request_limit', 'SELECT')
        AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'tenant_daily_request_limit', 'SELECT')
        AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'config_revision', 'SELECT')
      ) AS worker_source_registry_columns,
      EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles r
         WHERE r.rolname = 'infinyx_rina_worker_executor'
           AND NOT r.rolcanlogin AND NOT r.rolinherit AND NOT r.rolsuper
           AND NOT r.rolcreatedb AND NOT r.rolcreaterole
           AND NOT r.rolreplication AND NOT r.rolbypassrls
      ) AS executor_role_safe,
      NOT pg_catalog.has_schema_privilege('infinyx_rina_worker_executor', 'public', 'CREATE') AS executor_no_schema_create,
      NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_auth_members m
         WHERE m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rina_worker_executor')
            OR m.roleid = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rina_worker_executor')
      ) AS executor_no_role_memberships,
      NOT EXISTS (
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
      ) AS function_owners_safe,
      pg_catalog.to_regprocedure('public.rinovyx_rina_worker_list_targets(integer)') IS NOT NULL AS has_target_function,
      pg_catalog.to_regprocedure('public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)') IS NOT NULL AS has_ingest_function,
      pg_catalog.to_regprocedure('public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid)') IS NOT NULL AS has_base_reserve_function,
      pg_catalog.to_regprocedure('public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint)') IS NOT NULL AS has_base_outcome_function,
      pg_catalog.to_regprocedure('public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)') IS NOT NULL AS has_reserve_function,
      pg_catalog.to_regprocedure('public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)') IS NOT NULL AS has_outcome_function,
      pg_catalog.has_function_privilege(current_user, 'public.rinovyx_rina_worker_list_targets(integer)', 'EXECUTE') AS can_execute_target,
      pg_catalog.has_function_privilege(current_user, 'public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)', 'EXECUTE') AS can_execute_ingest,
      pg_catalog.has_function_privilege(current_user, 'public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)', 'EXECUTE') AS can_execute_reserve,
      pg_catalog.has_function_privilege(current_user, 'public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)', 'EXECUTE') AS can_execute_outcome,
      NOT pg_catalog.has_function_privilege(current_user, 'public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid)', 'EXECUTE') AS cannot_execute_base_reserve,
      NOT pg_catalog.has_function_privilege(current_user, 'public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint)', 'EXECUTE') AS cannot_execute_base_outcome,
      NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.prosecdef
           AND pg_catalog.has_function_privilege(current_user, p.oid, 'EXECUTE')
           AND p.oid NOT IN (
             'public.rinovyx_rina_worker_list_targets(integer)'::regprocedure,
             'public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)'::regprocedure,
             'public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)'::regprocedure,
             'public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)'::regprocedure
           )
      ) AS no_unexpected_security_definer_execute
  `);

  const readiness = result.rows[0] as RinaWorkerReadinessRow | undefined;
  if (!readiness || readiness.role_name !== "rinovyx_rina_worker" ||
      readiness.can_connect !== true || readiness.worker_role_safe !== true ||
      readiness.worker_no_schema_create !== true || readiness.worker_no_role_memberships !== true ||
      readiness.worker_no_table_privileges !== true || readiness.worker_no_unexpected_column_privileges !== true ||
      readiness.worker_no_sequence_privileges !== true || readiness.worker_source_registry_columns !== true ||
      readiness.executor_role_safe !== true || readiness.executor_no_schema_create !== true ||
      readiness.executor_no_role_memberships !== true || readiness.function_owners_safe !== true ||
      readiness.has_target_function !== true || readiness.has_ingest_function !== true ||
      readiness.has_base_reserve_function !== true || readiness.has_base_outcome_function !== true ||
      readiness.has_reserve_function !== true || readiness.has_outcome_function !== true ||
      readiness.can_execute_target !== true || readiness.can_execute_ingest !== true ||
      readiness.can_execute_reserve !== true || readiness.can_execute_outcome !== true ||
      readiness.cannot_execute_base_reserve !== true || readiness.cannot_execute_base_outcome !== true ||
      readiness.no_unexpected_security_definer_execute !== true) {
    throw new Error("Rina prospect worker database identity or least-privilege boundary is not ready.");
  }

  // Prove the worker has its intended read-only source-registry grant.
  await pool.query(
    "SELECT source_key, enabled, health_state, allowed_modes, approval_reference, approval_expires_at, secret_reference_name, max_results_per_request, global_daily_request_limit, tenant_daily_request_limit, config_revision FROM public.rinovyx_rina_prospect_sources LIMIT 0"
  );
}
