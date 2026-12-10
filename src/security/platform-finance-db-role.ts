import type { Pool } from "pg";

interface PlatformFinanceDatabaseIdentity {
  finance_api_member: boolean;
  finance_api_usage: boolean;
  app_member: boolean;
  executor_member: boolean;
  direct_memberships: string[];
  privileged_pg_roles: string[];
  can_login: boolean;
  inherits_privileges: boolean;
  bypass_rls: boolean;
  is_superuser: boolean;
  can_create_db: boolean;
  can_create_role: boolean;
  can_replicate: boolean;
  can_create_public_schema_objects: boolean;
  can_create_database_objects: boolean;
  can_execute_finance_wrapper: boolean;
  can_execute_unchecked_function: boolean;
  can_execute_mfa_verifier: boolean;
  can_read_signing_keys: boolean;
  can_read_assertion_uses: boolean;
  can_read_sessions: boolean;
  can_read_account_security: boolean;
  can_read_staff_accounts: boolean;
}

const FINANCE_IDENTITY_QUERY = `
  SELECT
    pg_catalog.pg_has_role(session_user, 'infinyx_platform_finance_api', 'MEMBER') AS finance_api_member,
    pg_catalog.pg_has_role(session_user, 'infinyx_platform_finance_api', 'USAGE') AS finance_api_usage,
    pg_catalog.pg_has_role(session_user, 'infinyx_app', 'MEMBER') AS app_member,
    pg_catalog.pg_has_role(session_user, 'infinyx_platform_finance_executor', 'MEMBER') AS executor_member,
    COALESCE((
      SELECT pg_catalog.jsonb_agg(parent.rolname::text ORDER BY parent.rolname)
        FROM pg_catalog.pg_auth_members membership
        JOIN pg_catalog.pg_roles parent ON parent.oid = membership.roleid
       WHERE membership.member = pg_catalog.to_regrole(session_user)
    ), '[]'::jsonb) AS direct_memberships,
    COALESCE((
      SELECT pg_catalog.jsonb_agg(privileged.rolname::text ORDER BY privileged.rolname)
        FROM pg_catalog.pg_roles privileged
       WHERE left(privileged.rolname, 3) = 'pg_'
         AND pg_catalog.pg_has_role(session_user, privileged.oid, 'MEMBER')
    ), '[]'::jsonb) AS privileged_pg_roles,
    role.rolcanlogin AS can_login,
    role.rolinherit AS inherits_privileges,
    role.rolbypassrls AS bypass_rls,
    role.rolsuper AS is_superuser,
    role.rolcreatedb AS can_create_db,
    role.rolcreaterole AS can_create_role,
    role.rolreplication AS can_replicate,
    pg_catalog.has_schema_privilege(session_user, 'public', 'CREATE') AS can_create_public_schema_objects,
    pg_catalog.has_database_privilege(session_user, current_database(), 'CREATE') AS can_create_database_objects,
    pg_catalog.has_function_privilege(session_user, 'public.platform_list_payment_submissions(uuid,text,text)', 'EXECUTE') AS can_execute_finance_wrapper,
    pg_catalog.has_function_privilege(session_user, 'public.platform_list_payment_submissions_unchecked_v1(uuid)', 'EXECUTE') AS can_execute_unchecked_function,
    pg_catalog.has_function_privilege(session_user, 'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)', 'EXECUTE') AS can_execute_mfa_verifier,
    pg_catalog.has_table_privilege(session_user, 'public.platform_finance_mfa_signing_keys', 'SELECT') AS can_read_signing_keys,
    pg_catalog.has_table_privilege(session_user, 'public.platform_finance_mfa_assertion_uses', 'SELECT') AS can_read_assertion_uses,
    pg_catalog.has_table_privilege(session_user, 'public.web_sessions', 'SELECT') AS can_read_sessions,
    pg_catalog.has_table_privilege(session_user, 'public.user_account_security', 'SELECT') AS can_read_account_security,
    pg_catalog.has_table_privilege(session_user, 'public.platform_staff_accounts', 'SELECT') AS can_read_staff_accounts
  FROM pg_catalog.pg_roles role
  WHERE role.rolname = session_user
`;

export async function assertPlatformFinanceDatabaseRole(pool: Pick<Pool, "query">): Promise<void> {
  const result = await pool.query<PlatformFinanceDatabaseIdentity>(FINANCE_IDENTITY_QUERY);
  const identity = result.rows[0];
  if (!identity) {
    throw new Error("Platform finance database login identity could not be read.");
  }
  const failedChecks: string[] = [];
  if (identity.finance_api_member !== true) failedChecks.push("finance_api_member");
  if (identity.finance_api_usage !== true) failedChecks.push("finance_api_usage");
  if (identity.app_member !== false) failedChecks.push("app_member");
  if (identity.executor_member !== false) failedChecks.push("executor_member");
  if (identity.direct_memberships.length !== 1 ||
      identity.direct_memberships[0] !== "infinyx_platform_finance_api") failedChecks.push("direct_memberships");
  if (identity.privileged_pg_roles.length !== 0) failedChecks.push("privileged_pg_roles");
  if (identity.can_login !== true) failedChecks.push("can_login");
  if (identity.inherits_privileges !== true) failedChecks.push("inherits_privileges");
  if (identity.bypass_rls !== false) failedChecks.push("bypass_rls");
  if (identity.is_superuser !== false) failedChecks.push("is_superuser");
  if (identity.can_create_db !== false) failedChecks.push("can_create_db");
  if (identity.can_create_role !== false) failedChecks.push("can_create_role");
  if (identity.can_replicate !== false) failedChecks.push("can_replicate");
  if (identity.can_create_public_schema_objects !== false) failedChecks.push("can_create_public_schema_objects");
  if (identity.can_create_database_objects !== false) failedChecks.push("can_create_database_objects");
  if (identity.can_execute_finance_wrapper !== true) failedChecks.push("can_execute_finance_wrapper");
  if (identity.can_execute_unchecked_function !== false) failedChecks.push("can_execute_unchecked_function");
  if (identity.can_execute_mfa_verifier !== false) failedChecks.push("can_execute_mfa_verifier");
  if (identity.can_read_signing_keys !== false) failedChecks.push("can_read_signing_keys");
  if (identity.can_read_assertion_uses !== false) failedChecks.push("can_read_assertion_uses");
  if (identity.can_read_sessions !== false) failedChecks.push("can_read_sessions");
  if (identity.can_read_account_security !== false) failedChecks.push("can_read_account_security");
  if (identity.can_read_staff_accounts !== false) failedChecks.push("can_read_staff_accounts");
  if (failedChecks.length > 0) {
    throw new Error(
      "Platform finance database login does not satisfy the isolated least-privilege role boundary: " +
      failedChecks.join(", ") +
      "; direct_memberships=" + identity.direct_memberships.join("|") +
      "; privileged_pg_roles=" + identity.privileged_pg_roles.join("|")
    );
  }
}
