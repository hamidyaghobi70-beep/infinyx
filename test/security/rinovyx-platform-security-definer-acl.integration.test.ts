import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX platform SECURITY DEFINER ACL boundary", () => {
  let admin: Pool;

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false });
  }, 30_000);

  afterAll(async () => {
    await admin?.end();
  });

  it("keeps the permission checker private while preserving the explicit app grant", async () => {
    const result = await admin.query<{
      permission_public_execute: boolean;
      permission_app_execute: boolean;
      otp_audit_public_execute: boolean;
      otp_audit_app_execute: boolean;
      order_rate_public_execute: boolean;
      order_rate_app_execute: boolean;
      otp_acceptance_public_execute: boolean;
      otp_acceptance_app_execute: boolean;
      migration_default_public_execute: boolean;
    }>(
      `SELECT
         has_function_privilege('public',
           'public.platform_check_permission(uuid,text)', 'EXECUTE') AS permission_public_execute,
         has_function_privilege('infinyx_app',
           'public.platform_check_permission(uuid,text)', 'EXECUTE') AS permission_app_execute,
         has_function_privilege('public',
           'public.record_rinovyx_phone_otp_audit_event()', 'EXECUTE') AS otp_audit_public_execute,
         has_function_privilege('infinyx_app',
           'public.record_rinovyx_phone_otp_audit_event()', 'EXECUTE') AS otp_audit_app_execute,
         has_function_privilege('public',
           'public.validate_rinovyx_order_item_commission_rate()', 'EXECUTE') AS order_rate_public_execute,
         has_function_privilege('infinyx_app',
           'public.validate_rinovyx_order_item_commission_rate()', 'EXECUTE') AS order_rate_app_execute,
         has_function_privilege('public',
           'public.validate_rinovyx_phone_otp_acceptance()', 'EXECUTE') AS otp_acceptance_public_execute,
         has_function_privilege('infinyx_app',
           'public.validate_rinovyx_phone_otp_acceptance()', 'EXECUTE') AS otp_acceptance_app_execute,
         EXISTS (
           SELECT 1
             FROM pg_catalog.pg_default_acl defaults
             JOIN pg_catalog.pg_namespace ns ON ns.oid = defaults.defaclnamespace
             CROSS JOIN LATERAL aclexplode(defaults.defaclacl) privilege
            WHERE defaults.defaclrole = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='rinovyx_app')
              AND defaults.defaclobjtype = 'f'
              AND ns.nspname = 'public'
              AND privilege.grantee = 0
              AND privilege.privilege_type = 'EXECUTE'
         ) AS migration_default_public_execute`
    );

    expect(result.rows[0]).toEqual({
      permission_public_execute: false,
      permission_app_execute: true,
      otp_audit_public_execute: false,
      otp_audit_app_execute: false,
      order_rate_public_execute: false,
      order_rate_app_execute: false,
      otp_acceptance_public_execute: false,
      otp_acceptance_app_execute: false,
      migration_default_public_execute: false
    });
  });
  it("restricts the runtime login to the reviewed infinyx_app privilege set", async () => {
    const existence = await admin.query<{ runtime_exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='rinovyx_runtime') AS runtime_exists"
    );
    if (!existence.rows[0]?.runtime_exists) return;

    const result = await admin.query<{
      runtime_login: boolean;
      runtime_privileged: boolean;
      runtime_inherits_app: boolean;
      direct_table_grants: number;
      direct_sequence_grants: number;
      direct_schema_grant: boolean;
      migration_default_acl_entries: number;
      schema_usage: boolean;
      seller_receiving_select: boolean;
      orders_select: boolean;
      migration_ledger_select: boolean;
      permission_checker_execute: boolean;
    }>(`
      SELECT r.rolcanlogin AS runtime_login,
             (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls) AS runtime_privileged,
             pg_catalog.pg_has_role('rinovyx_runtime','infinyx_app','USAGE') AS runtime_inherits_app,
             (SELECT count(*)::int FROM information_schema.role_table_grants
               WHERE grantee='rinovyx_runtime' AND table_schema='public') AS direct_table_grants,
             (SELECT count(*)::int FROM information_schema.role_usage_grants
               WHERE grantee='rinovyx_runtime' AND object_schema='public') AS direct_sequence_grants,
             COALESCE((SELECT nspacl::text ILIKE '%rinovyx_runtime%'
                         FROM pg_catalog.pg_namespace WHERE nspname='public'), false) AS direct_schema_grant,
             (SELECT count(*)::int FROM pg_catalog.pg_default_acl
               WHERE defaclrole=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=session_user)
                 AND defaclacl::text ILIKE '%rinovyx_runtime%') AS migration_default_acl_entries,
             has_schema_privilege('rinovyx_runtime','public','USAGE') AS schema_usage,
             has_table_privilege('rinovyx_runtime','public.rinovyx_seller_receiving_details','SELECT') AS seller_receiving_select,
             has_table_privilege('rinovyx_runtime','public.orders','SELECT') AS orders_select,
             has_table_privilege('rinovyx_runtime','public.pgmigrations','SELECT') AS migration_ledger_select,
             has_function_privilege('rinovyx_runtime','public.platform_check_permission(uuid,text)','EXECUTE') AS permission_checker_execute
        FROM pg_catalog.pg_roles r
       WHERE r.rolname='rinovyx_runtime'
    `);

    expect(result.rows[0]).toEqual({
      runtime_login: true,
      runtime_privileged: false,
      runtime_inherits_app: true,
      direct_table_grants: 0,
      direct_sequence_grants: 0,
      direct_schema_grant: false,
      migration_default_acl_entries: 0,
      schema_usage: true,
      seller_receiving_select: true,
      orders_select: false,
      migration_ledger_select: false,
      permission_checker_execute: true
    });
  });

});
