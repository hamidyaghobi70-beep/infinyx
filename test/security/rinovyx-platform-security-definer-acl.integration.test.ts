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
});
