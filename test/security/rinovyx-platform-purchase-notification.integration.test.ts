import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX platform purchase notification PostgreSQL boundary", () => {
  let admin: Pool;

  beforeAll(() => {
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 3 });
  });

  afterAll(async () => {
    await admin?.end();
  });

  it("uses isolated non-login writer and reader roles and a verified-deposit-only trigger", async () => {
    const roles = await admin.query<{
      rolname: string; rolcanlogin: boolean; rolsuper: boolean; rolbypassrls: boolean;
      rolcreaterole: boolean; rolcreatedb: boolean;
    }>(
      `SELECT rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
         FROM pg_catalog.pg_roles
        WHERE rolname IN (
          'infinyx_platform_notification_writer',
          'infinyx_platform_notification_reader'
        )
        ORDER BY rolname`
    );
    expect(roles.rows).toHaveLength(2);
    for (const role of roles.rows) {
      expect(role.rolcanlogin).toBe(false);
      expect(role.rolsuper).toBe(false);
      expect(role.rolbypassrls).toBe(true);
      expect(role.rolcreaterole).toBe(false);
      expect(role.rolcreatedb).toBe(false);
    }

    const table = await admin.query<{
      rls_enabled: boolean; rls_forced: boolean; app_select: boolean; app_insert: boolean;
      app_update: boolean; reader_select: boolean; reader_update: boolean;
      writer_insert: boolean; writer_update: boolean; app_reader_member: boolean;
      app_writer_member: boolean;
    }>(
      `SELECT c.relrowsecurity AS rls_enabled,
              c.relforcerowsecurity AS rls_forced,
              has_table_privilege('infinyx_app', c.oid, 'SELECT') AS app_select,
              has_table_privilege('infinyx_app', c.oid, 'INSERT') AS app_insert,
              has_table_privilege('infinyx_app', c.oid, 'UPDATE') AS app_update,
              has_table_privilege('infinyx_platform_notification_reader', c.oid, 'SELECT') AS reader_select,
              has_table_privilege('infinyx_platform_notification_reader', c.oid, 'UPDATE') AS reader_update,
              has_table_privilege('infinyx_platform_notification_writer', c.oid, 'INSERT') AS writer_insert,
              has_table_privilege('infinyx_platform_notification_writer', c.oid, 'UPDATE') AS writer_update,
              pg_has_role('infinyx_app', 'infinyx_platform_notification_reader', 'MEMBER') AS app_reader_member,
              pg_has_role('infinyx_app', 'infinyx_platform_notification_writer', 'MEMBER') AS app_writer_member
         FROM pg_catalog.pg_class c
        WHERE c.oid = 'public.rinovyx_platform_purchase_notifications'::regclass`
    );
    expect(table.rows[0]).toEqual({
      rls_enabled: true, rls_forced: true,
      app_select: false, app_insert: false, app_update: false,
      reader_select: true, reader_update: true,
      writer_insert: true, writer_update: false,
      app_reader_member: false, app_writer_member: false
    });

    const trigger = await admin.query<{ definition: string; owner: string; security_definer: boolean }>(
      `SELECT pg_get_triggerdef(trigger_row.oid) AS definition,
              pg_catalog.pg_get_userbyid(function_row.proowner) AS owner,
              function_row.prosecdef AS security_definer
         FROM pg_catalog.pg_trigger trigger_row
         JOIN pg_catalog.pg_proc function_row ON function_row.oid = trigger_row.tgfoid
        WHERE trigger_row.tgrelid = 'public.rinovyx_deposit_ledger_events'::regclass
          AND trigger_row.tgname = 'rinovyx_platform_purchase_notification_after_verified_deposit'`
    );
    expect(trigger.rows).toHaveLength(1);
    expect(trigger.rows[0]?.definition).toContain("deposit_verified");
    expect(trigger.rows[0]?.definition).not.toContain("payment_reported");
    expect(trigger.rows[0]?.owner).toBe("infinyx_platform_notification_writer");
    expect(trigger.rows[0]?.security_definer).toBe(true);
  });

  it("returns an audited empty feed only to an active, explicitly assigned platform recipient", async () => {
    const actor = randomUUID();
    const provisioner = randomUUID();
    await admin.query("INSERT INTO public.users (id) VALUES ($1), ($2)", [actor, provisioner]);
    await admin.query(
      "INSERT INTO public.platform_staff_accounts (user_id, created_by_user_id) VALUES ($1, $2)",
      [actor, provisioner]
    );
    await admin.query(
      "INSERT INTO public.platform_staff_role_assignments (user_id, role_key, assigned_by_user_id) VALUES ($1, 'platform_finance_viewer', $2)",
      [actor, provisioner]
    );

    const correlation = randomUUID();
    const client = await admin.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [actor]);
      await client.query("SET LOCAL ROLE infinyx_app");
      const result = await client.query<{ result: { notifications: unknown[]; unreadCount: number } }>(
        "SELECT public.platform_list_purchase_notifications($1::uuid, 20, $2::uuid) AS result",
        [actor, correlation]
      );
      expect(result.rows[0]?.result).toEqual({ notifications: [], unreadCount: 0 });
      await client.query("COMMIT");
    } finally {
      client.release();
    }

    const audit = await admin.query<{ actor_user_id: string; resource_type: string; resource_id: string }>(
      "SELECT actor_user_id::text, resource_type, resource_id FROM public.security_audit_events WHERE correlation_id = $1",
      [correlation]
    );
    expect(audit.rows).toEqual([{
      actor_user_id: actor,
      resource_type: "platform.purchase_notifications.queue",
      resource_id: "queue"
    }]);

    const unauthorized = await admin.connect();
    try {
      await unauthorized.query("BEGIN");
      const unauthorizedActor = randomUUID();
      await unauthorized.query("SELECT set_config('app.user_id', $1, true)", [unauthorizedActor]);
      await unauthorized.query("SET LOCAL ROLE infinyx_app");
      await expect(unauthorized.query(
        "SELECT public.platform_list_purchase_notifications($1::uuid, 20, $2::uuid)",
        [unauthorizedActor, randomUUID()]
      )).rejects.toMatchObject({ code: "42501" });
      await unauthorized.query("ROLLBACK");
    } finally {
      unauthorized.release();
    }
  });

  it("does not grant the application role direct notification-table access", async () => {
    const actor = randomUUID();
    const client = await admin.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE infinyx_app");
      await expect(client.query(
        "SELECT notification_id FROM public.rinovyx_platform_purchase_notifications LIMIT 1"
      )).rejects.toMatchObject({ code: "42501" });
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    expect(actor).toMatch(UUID_PATTERN);
  });
});

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
