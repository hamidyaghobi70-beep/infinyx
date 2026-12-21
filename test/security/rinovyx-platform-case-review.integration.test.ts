import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX platform customer-case review PostgreSQL boundary", () => {
  let admin: Pool;

  beforeAll(() => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 2 });
  });

  afterAll(async () => {
    await admin?.end();
  });

  it("owns the read functions with a non-login, non-superuser BYPASSRLS executor", async () => {
    const role = await admin.query<{
      rolcanlogin: boolean; rolsuper: boolean; rolbypassrls: boolean;
      rolcreaterole: boolean; rolcreatedb: boolean;
    }>(
      `SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
         FROM pg_catalog.pg_roles
        WHERE rolname = 'infinyx_platform_case_reader'`
    );
    expect(role.rows).toEqual([{
      rolcanlogin: false, rolsuper: false, rolbypassrls: true,
      rolcreaterole: false, rolcreatedb: false
    }]);

    const functions = await admin.query<{
      proname: string; prosecdef: boolean; owner: string; proconfig: string[] | null;
      app_execute: boolean; public_execute: boolean;
    }>(
      `SELECT p.proname, p.prosecdef, pg_catalog.pg_get_userbyid(p.proowner) AS owner,
              p.proconfig,
              has_function_privilege('infinyx_app', p.oid, 'EXECUTE') AS app_execute,
              EXISTS (
                SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
                 WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
              ) AS public_execute
         FROM pg_catalog.pg_proc p
         JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN ('platform_list_customer_cases', 'platform_get_customer_case')
        ORDER BY p.proname`
    );
    expect(functions.rows).toHaveLength(2);
    for (const fn of functions.rows) {
      expect(fn.prosecdef).toBe(true);
      expect(fn.owner).toBe("infinyx_platform_case_reader");
      expect(fn.proconfig).toContain("search_path=pg_catalog, public");
      expect(fn.proconfig).toContain("row_security=off");
      expect(fn.app_execute).toBe(true);
      expect(fn.public_execute).toBe(false);
    }
  });

  it("grants only selected case/event reads and audit inserts, never case or ledger mutation", async () => {
    const result = await admin.query<{
      case_id_read: boolean; tenant_id_read: boolean; reason_read: boolean;
      seller_actor_read: boolean; event_history_read: boolean;
      case_update: boolean; case_insert: boolean; event_update: boolean;
      ledger_select: boolean; ledger_insert: boolean; ledger_update: boolean;
      audit_event_insert: boolean; audit_update: boolean; schema_create: boolean;
      app_can_assume_reader: boolean;
    }>(
      `SELECT
         has_column_privilege('infinyx_platform_case_reader', 'public.rinovyx_public_order_cases', 'case_id', 'SELECT') AS case_id_read,
         has_column_privilege('infinyx_platform_case_reader', 'public.rinovyx_public_order_cases', 'tenant_id', 'SELECT') AS tenant_id_read,
         has_column_privilege('infinyx_platform_case_reader', 'public.rinovyx_public_order_cases', 'reason_code', 'SELECT') AS reason_read,
         has_column_privilege('infinyx_platform_case_reader', 'public.rinovyx_public_order_cases', 'seller_actor_user_id', 'SELECT') AS seller_actor_read,
         has_column_privilege('infinyx_platform_case_reader', 'public.rinovyx_public_order_case_events', 'event_code', 'SELECT') AS event_history_read,
         has_table_privilege('infinyx_platform_case_reader', 'public.rinovyx_public_order_cases', 'UPDATE') AS case_update,
         has_table_privilege('infinyx_platform_case_reader', 'public.rinovyx_public_order_cases', 'INSERT') AS case_insert,
         has_table_privilege('infinyx_platform_case_reader', 'public.rinovyx_public_order_case_events', 'UPDATE') AS event_update,
         has_table_privilege('infinyx_platform_case_reader', 'public.rinovyx_financial_ledger', 'SELECT') AS ledger_select,
         has_table_privilege('infinyx_platform_case_reader', 'public.rinovyx_financial_ledger', 'INSERT') AS ledger_insert,
         has_table_privilege('infinyx_platform_case_reader', 'public.rinovyx_financial_ledger', 'UPDATE') AS ledger_update,
         has_column_privilege('infinyx_platform_case_reader', 'public.security_audit_events', 'event_type', 'INSERT') AS audit_event_insert,
         has_table_privilege('infinyx_platform_case_reader', 'public.security_audit_events', 'UPDATE') AS audit_update,
         has_schema_privilege('infinyx_platform_case_reader', 'public', 'CREATE') AS schema_create,
         pg_has_role('infinyx_app', 'infinyx_platform_case_reader', 'MEMBER') AS app_can_assume_reader`
    );
    expect(result.rows[0]).toEqual({
      case_id_read: true, tenant_id_read: true, reason_read: true,
      seller_actor_read: false, event_history_read: true,
      case_update: false, case_insert: false, event_update: false,
      ledger_select: false, ledger_insert: false, ledger_update: false,
      audit_event_insert: true, audit_update: false, schema_create: false,
      app_can_assume_reader: false
    });
  });

  it("returns an authorized read and commits its audit event atomically with the database function", async () => {
    const actor = randomUUID();
    const provisioner = randomUUID();
    await admin.query("INSERT INTO public.users (id) VALUES ($1), ($2)", [actor, provisioner]);
    await admin.query(
      "INSERT INTO public.platform_staff_accounts (user_id, created_by_user_id) VALUES ($1, $2)",
      [actor, provisioner]
    );
    await admin.query(
      "INSERT INTO public.platform_staff_role_assignments (user_id, role_key, assigned_by_user_id) VALUES ($1, 'platform_case_reviewer', $2)",
      [actor, provisioner]
    );

    const expectedQueue = await admin.query<{ case_id: string }>(
      `SELECT case_id::text
         FROM public.rinovyx_public_order_cases
        ORDER BY submitted_at DESC, case_id DESC
        LIMIT 10`
    );
    const expectedCaseIds = expectedQueue.rows.map(row => row.case_id);
    const rollbackCorrelation = randomUUID();
    const client = await admin.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [actor]);
      await client.query("SET LOCAL ROLE infinyx_app");
      const rolledBackRead = await client.query<{ result: { cases: unknown[] } }>(
        "SELECT public.platform_list_customer_cases($1::uuid, 10, $2::uuid) AS result",
        [actor, rollbackCorrelation]
      );
      const rolledBackCaseIds = (rolledBackRead.rows[0]?.result.cases ?? [])
        .map((item: unknown) => (item as { caseId: string }).caseId);
      expect(rolledBackCaseIds).toEqual(expectedCaseIds);
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }

    const rolledBackAudit = await admin.query(
      "SELECT 1 FROM public.security_audit_events WHERE correlation_id = $1",
      [rollbackCorrelation]
    );
    expect(rolledBackAudit.rowCount).toBe(0);

    const committedCorrelation = randomUUID();
    const committedClient = await admin.connect();
    try {
      await committedClient.query("BEGIN");
      await committedClient.query("SELECT set_config('app.user_id', $1, true)", [actor]);
      await committedClient.query("SET LOCAL ROLE infinyx_app");
      const committedRead = await committedClient.query<{ result: { cases: unknown[] } }>(
        "SELECT public.platform_list_customer_cases($1::uuid, 10, $2::uuid) AS result",
        [actor, committedCorrelation]
      );
      const committedCaseIds = (committedRead.rows[0]?.result.cases ?? [])
        .map((item: unknown) => (item as { caseId: string }).caseId);
      expect(committedCaseIds).toEqual(expectedCaseIds);
      await committedClient.query("COMMIT");
    } finally {
      committedClient.release();
    }

    const committedAudit = await admin.query<{
      actor_user_id: string; resource_type: string; resource_id: string;
    }>(
      "SELECT actor_user_id::text, resource_type, resource_id FROM public.security_audit_events WHERE correlation_id = $1",
      [committedCorrelation]
    );
    expect(committedAudit.rows).toEqual([{
      actor_user_id: actor,
      resource_type: "platform.customer_case.queue",
      resource_id: "queue"
    }]);
  });

  it("rejects direct function execution without an active platform reviewer assignment", async () => {
    const actor = randomUUID();
    const client = await admin.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [actor]);
      await expect(client.query(
        "SELECT public.platform_list_customer_cases($1::uuid, 10, $2::uuid)",
        [actor, randomUUID()]
      )).rejects.toMatchObject({ code: "42501" });
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  });
});
