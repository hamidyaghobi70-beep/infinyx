import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { assertPlatformFinanceDatabaseRole } from "../../src/security/platform-finance-db-role.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

const financeFunctions = [
  "public.platform_check_permission(uuid, text)",
  "public.platform_record_authorization_denial(uuid, text, text)",
  "public.platform_verify_payment(uuid, uuid, text, text)",
  "public.platform_reject_payment(uuid, uuid, text, text, text)",
  "public.platform_list_payment_submissions(uuid, text, text)",
  "public.platform_get_payment_submission(uuid, uuid, text, text)",
  "public.platform_list_settlements(uuid, text, text)",
  "public.platform_list_seller_payment_instructions(uuid, text, text)",
  "public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)",
  "public.platform_list_buyer_payment_receipts(uuid, text, text)",
  "public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)",
  "public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)"
] as const;

postgresDescribe("PostgreSQL platform finance execution boundary", () => {
  let admin: Pool;
  let ordinary: Pool;
  let finance: Pool;
  let ordinaryRole: string;
  let financeRole: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false });
    const suffix = randomBytes(8).toString("hex");
    ordinaryRole = `rinovyx_finance_app_test_${suffix}`;
    financeRole = `rinovyx_finance_api_test_${suffix}`;
    const ordinaryPassword = randomBytes(32).toString("hex");
    const financePassword = randomBytes(32).toString("hex");

    await admin.query(
      `CREATE ROLE ${ordinaryRole} LOGIN PASSWORD '${ordinaryPassword}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`
    );
    await admin.query(`GRANT infinyx_app TO ${ordinaryRole}`);

    await admin.query(
      `CREATE ROLE ${financeRole} LOGIN PASSWORD '${financePassword}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`
    );
    await admin.query(`GRANT infinyx_platform_finance_api TO ${financeRole}`);

    const ordinaryUrl = new URL(databaseUrl!);
    ordinaryUrl.username = ordinaryRole;
    ordinaryUrl.password = ordinaryPassword;
    ordinary = new Pool({ connectionString: ordinaryUrl.toString(), ssl: false });

    const financeUrl = new URL(databaseUrl!);
    financeUrl.username = financeRole;
    financeUrl.password = financePassword;
    finance = new Pool({ connectionString: financeUrl.toString(), ssl: false });
  }, 30_000);

  afterAll(async () => {
    await ordinary?.end();
    await finance?.end();
    if (admin) {
      if (ordinaryRole) {
        await admin.query(`REVOKE infinyx_app FROM ${ordinaryRole}`);
        await admin.query(`DROP OWNED BY ${ordinaryRole}`);
        await admin.query(`DROP ROLE ${ordinaryRole}`);
      }
      if (financeRole) {
        await admin.query(`REVOKE infinyx_platform_finance_api FROM ${financeRole}`);
        await admin.query(`DROP OWNED BY ${financeRole}`);
        await admin.query(`DROP ROLE ${financeRole}`);
      }
      await admin.end();
    }
  });

  it("keeps the finance group role non-login, NOBYPASSRLS and schema least-privileged", async () => {
    const result = await admin.query<{
      can_login: boolean;
      bypass_rls: boolean;
      can_use_schema: boolean;
      can_create_schema: boolean;
      app_is_member: boolean;
      can_read_staff_directory: boolean;
      can_read_receipt_table: boolean;
    }>("SELECT role.rolcanlogin AS can_login, role.rolbypassrls AS bypass_rls, has_schema_privilege(role.rolname, 'public', 'USAGE') AS can_use_schema, has_schema_privilege(role.rolname, 'public', 'CREATE') AS can_create_schema, pg_has_role('infinyx_app', role.rolname, 'MEMBER') AS app_is_member, has_table_privilege(role.rolname, 'public.platform_staff_accounts', 'SELECT') AS can_read_staff_directory, has_table_privilege(role.rolname, 'public.rinovyx_buyer_payment_receipts', 'SELECT') AS can_read_receipt_table FROM pg_catalog.pg_roles role WHERE role.rolname = 'infinyx_platform_finance_api'");
    expect(result.rows[0]?.can_login).toBe(false);
    expect(result.rows[0]?.bypass_rls).toBe(false);
    expect(result.rows[0]?.can_use_schema).toBe(true);
    expect(result.rows[0]?.can_create_schema).toBe(false);
    expect(result.rows[0]?.app_is_member).toBe(false);
    expect(result.rows[0]?.can_read_staff_directory).toBe(false);
    expect(result.rows[0]?.can_read_receipt_table).toBe(false);
  });

  it("prevents ordinary and finance API roles from inheriting the BYPASSRLS executor", async () => {
    const membership = await admin.query<{
      app_inherits_executor: boolean;
      finance_api_inherits_executor: boolean;
      ordinary_login_inherits_executor: boolean;
      finance_login_inherits_executor: boolean;
    }>(`
      SELECT
        pg_has_role('infinyx_app', 'infinyx_platform_finance_executor', 'MEMBER') AS app_inherits_executor,
        pg_has_role('infinyx_platform_finance_api', 'infinyx_platform_finance_executor', 'MEMBER') AS finance_api_inherits_executor,
        pg_has_role($1::name, 'infinyx_platform_finance_executor', 'MEMBER') AS ordinary_login_inherits_executor,
        pg_has_role($2::name, 'infinyx_platform_finance_executor', 'MEMBER') AS finance_login_inherits_executor
    `, [ordinaryRole, financeRole]);
    expect(membership.rows[0]).toEqual({
      app_inherits_executor: false,
      finance_api_inherits_executor: false,
      ordinary_login_inherits_executor: false,
      finance_login_inherits_executor: false
    });

    await admin.query(`GRANT infinyx_platform_finance_executor TO ${financeRole}`);
    try {
      await expect(assertPlatformFinanceDatabaseRole(finance))
        .rejects.toThrow("isolated least-privilege role boundary");
    } finally {
      await admin.query(`REVOKE infinyx_platform_finance_executor FROM ${financeRole}`);
    }
    await expect(assertPlatformFinanceDatabaseRole(finance)).resolves.toBeUndefined();
  });

  it("denies direct table privileges to the finance API login boundary", async () => {
    const sensitiveTables = [
      "public.platform_staff_accounts",
      "public.platform_staff_role_assignments",
      "public.platform_finance_mfa_signing_keys",
      "public.platform_finance_mfa_assertion_uses",
      "public.rinovyx_settlement_payment_submissions",
      "public.rinovyx_daily_settlement_statements",
      "public.rinovyx_seller_payment_instructions",
      "public.rinovyx_buyer_payment_receipts"
    ];
    const result = await admin.query<{
      table_name: string;
      can_select: boolean;
      can_insert: boolean;
      can_update: boolean;
      can_delete: boolean;
      can_truncate: boolean;
    }>(`
      SELECT table_name,
             has_table_privilege('infinyx_platform_finance_api', table_name, 'SELECT') AS can_select,
             has_table_privilege('infinyx_platform_finance_api', table_name, 'INSERT') AS can_insert,
             has_table_privilege('infinyx_platform_finance_api', table_name, 'UPDATE') AS can_update,
             has_table_privilege('infinyx_platform_finance_api', table_name, 'DELETE') AS can_delete,
             has_table_privilege('infinyx_platform_finance_api', table_name, 'TRUNCATE') AS can_truncate
        FROM unnest($1::text[]) AS table_name
    `, [sensitiveTables]);
    expect(result.rows).toHaveLength(sensitiveTables.length);
    for (const row of result.rows) {
      expect(row, row.table_name).toMatchObject({
        can_select: false,
        can_insert: false,
        can_update: false,
        can_delete: false,
        can_truncate: false
      });
    }
  });

  it("limits the finance executor to the account-state columns needed for MFA session locking", async () => {
    const result = await admin.query<{
      table_select: boolean;
      user_id_select: boolean;
      status_select: boolean;
      status_update: boolean;
      version_update: boolean;
      table_update: boolean;
    }>(`
      SELECT EXISTS (
                SELECT 1
                  FROM pg_catalog.pg_class relation
                  CROSS JOIN LATERAL pg_catalog.aclexplode(
                    COALESCE(relation.relacl, pg_catalog.acldefault('r', relation.relowner))
                  ) privilege
                 WHERE relation.oid = 'public.user_account_security'::regclass
                   AND privilege.grantee = 'infinyx_platform_finance_executor'::regrole
                   AND privilege.privilege_type = 'SELECT'
              ) AS table_select,
             has_column_privilege('infinyx_platform_finance_executor', 'public.user_account_security', 'user_id', 'SELECT') AS user_id_select,
             has_column_privilege('infinyx_platform_finance_executor', 'public.user_account_security', 'status', 'SELECT') AS status_select,
             has_column_privilege('infinyx_platform_finance_executor', 'public.user_account_security', 'status', 'UPDATE') AS status_update,
             has_column_privilege('infinyx_platform_finance_executor', 'public.user_account_security', 'version', 'UPDATE') AS version_update,
             has_table_privilege('infinyx_platform_finance_executor', 'public.user_account_security', 'UPDATE') AS table_update
    `);
    expect(result.rows[0]).toEqual({
      table_select: false,
      user_id_select: true,
      status_select: true,
      status_update: true,
      version_update: false,
      table_update: false
    });
  });

  it("exposes only the twelve permission/audit and MFA-gated finance entry points to the finance role", async () => {
    const result = await admin.query<{
      signature: string;
      app_can_execute: boolean;
      finance_can_execute: boolean;
      public_can_execute: boolean;
    }>(`
      SELECT signature,
             has_function_privilege('infinyx_app', signature, 'EXECUTE') AS app_can_execute,
             has_function_privilege('infinyx_platform_finance_api', signature, 'EXECUTE') AS finance_can_execute,
             EXISTS (
               SELECT 1
                 FROM pg_catalog.pg_proc proc
                 CROSS JOIN LATERAL aclexplode(
                   COALESCE(proc.proacl, acldefault('f', proc.proowner))
                 ) acl
                WHERE proc.oid = signature::regprocedure
                  AND acl.grantee = 0
                  AND acl.privilege_type = 'EXECUTE'
             ) AS public_can_execute
        FROM unnest($1::text[]) signature
    `, [financeFunctions]);

    expect(result.rows).toHaveLength(financeFunctions.length);
    for (const row of result.rows) {
      expect(row.app_can_execute, row.signature).toBe(false);
      expect(row.finance_can_execute, row.signature).toBe(true);
      expect(row.public_can_execute, row.signature).toBe(false);
    }
  });

  it("keeps upload clean-state transitions unavailable to the ordinary app role", async () => {
    const uploadFunctions = [
      "public.rinovyx_transition_product_image_scan(text, uuid, varchar)",
      "public.rinovyx_buyer_record_clean_receipt(bytea, uuid, varchar, char, varchar, bigint, uuid)"
    ];
    const result = await admin.query<{ signature: string; app_can_execute: boolean; public_can_execute: boolean }>(`
      SELECT signature,
             has_function_privilege('infinyx_app', signature, 'EXECUTE') AS app_can_execute,
             EXISTS (
               SELECT 1
                 FROM pg_catalog.pg_proc proc
                 CROSS JOIN LATERAL aclexplode(
                   COALESCE(proc.proacl, acldefault('f', proc.proowner))
                 ) acl
                WHERE proc.oid = signature::regprocedure
                  AND acl.grantee = 0
                  AND acl.privilege_type = 'EXECUTE'
             ) AS public_can_execute
        FROM unnest($1::text[]) signature
    `, [uploadFunctions]);
    expect(result.rows).toHaveLength(uploadFunctions.length);
    for (const row of result.rows) {
      expect(row.app_can_execute, row.signature).toBe(false);
      expect(row.public_can_execute, row.signature).toBe(false);
    }
    await expect(
      ordinary.query("SELECT public.rinovyx_transition_product_image_scan('00000000-0000-4000-8000-000000000000', '00000000-0000-4000-8000-000000000000'::uuid, 'clean')")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("blocks a direct SQL caller using the ordinary app role even after spoofing app.user_id", async () => {
    const actor = randomUUID();
    const client = await ordinary.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [actor]);
      await expect(
        client.query(
          "SELECT public.platform_check_permission($1::uuid, 'platform.finance.payment.read')",
          [actor]
        )
      ).rejects.toMatchObject({ code: "42501" });
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }

    const result = await ordinary.query<{ can_execute: boolean }>(
      "SELECT has_function_privilege(current_user, $1, 'EXECUTE') AS can_execute",
      [financeFunctions[2]]
    );
    expect(result.rows[0]?.can_execute).toBe(false);
  });

  it("validates the runtime finance login and rejects extra role or table privileges", async () => {
    await expect(assertPlatformFinanceDatabaseRole(finance)).resolves.toBeUndefined();

    await admin.query(`GRANT infinyx_app TO ${financeRole}`);
    await expect(assertPlatformFinanceDatabaseRole(finance))
      .rejects.toThrow("isolated least-privilege role boundary");
    await admin.query(`REVOKE infinyx_app FROM ${financeRole}`);

    await admin.query(`GRANT SELECT ON public.platform_finance_mfa_signing_keys TO ${financeRole}`);
    await expect(assertPlatformFinanceDatabaseRole(finance))
      .rejects.toThrow("isolated least-privilege role boundary");
    await admin.query(`REVOKE SELECT ON public.platform_finance_mfa_signing_keys FROM ${financeRole}`);

    await expect(assertPlatformFinanceDatabaseRole(finance)).resolves.toBeUndefined();
  });

  it("allows the finance login to check permissions but denies finance data without a signed assertion", async () => {
    const actor = randomUUID();
    await finance.query("SELECT set_config('app.user_id', $1, false)", [actor]);
    const result = await finance.query<{ decision: string }>(
      "SELECT public.platform_check_permission($1::uuid, 'platform.finance.payment.read') AS decision",
      [actor]
    );
    expect(result.rows[0]?.decision).toBe("staff_inactive");
    const financeDataCalls: Array<{ sql: string; values: unknown[] }> = [
      { sql: "SELECT public.platform_verify_payment($1::uuid,$2::uuid,NULL::text,NULL::text)", values: [actor, randomUUID()] },
      { sql: "SELECT public.platform_reject_payment($1::uuid,$2::uuid,'test',NULL::text,NULL::text)", values: [actor, randomUUID()] },
      { sql: "SELECT public.platform_list_payment_submissions($1::uuid,NULL::text,NULL::text)", values: [actor] },
      { sql: "SELECT public.platform_get_payment_submission($1::uuid,$2::uuid,NULL::text,NULL::text)", values: [actor, randomUUID()] },
      { sql: "SELECT public.platform_list_settlements($1::uuid,NULL::text,NULL::text)", values: [actor] },
      { sql: "SELECT public.platform_list_seller_payment_instructions($1::uuid,NULL::text,NULL::text)", values: [actor] },
      { sql: "SELECT public.platform_review_seller_payment_instruction($1::uuid,$2::uuid,'verify',NULL,NULL::text,NULL::text)", values: [actor, randomUUID()] },
      { sql: "SELECT public.platform_list_buyer_payment_receipts($1::uuid,NULL::text,NULL::text)", values: [actor] },
      { sql: "SELECT public.platform_get_buyer_receipt_content_ref($1::uuid,$2::uuid,NULL::text,NULL::text)", values: [actor, randomUUID()] },
      { sql: "SELECT public.platform_review_buyer_payment_receipt($1::uuid,$2::uuid,'verify',NULL,$3::uuid,NULL::text,NULL::text)", values: [actor, randomUUID(), randomUUID()] }
    ];
    for (const call of financeDataCalls) {
      await expect(finance.query(call.sql, call.values)).rejects.toMatchObject({ code: "42501" });
    }

    const identity = await finance.query<{
      session_user: string;
      can_login: boolean;
      bypass_rls: boolean;
      app_is_member: boolean;
    }>(`
      SELECT session_user,
             role.rolcanlogin AS can_login,
             role.rolbypassrls AS bypass_rls,
             pg_has_role(session_user, 'infinyx_app', 'MEMBER') AS app_is_member
        FROM pg_catalog.pg_roles role
       WHERE role.rolname = session_user
    `);
    expect(identity.rows[0]?.session_user).toBe(financeRole);
    expect(identity.rows[0]?.can_login).toBe(true);
    expect(identity.rows[0]?.bypass_rls).toBe(false);
    expect(identity.rows[0]?.app_is_member).toBe(false);
  });
});
