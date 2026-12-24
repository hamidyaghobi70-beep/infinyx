import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX order-review PostgreSQL privilege boundary", () => {
  let admin: Pool;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("PostgreSQL integration database URL is required.");
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 2 });
  }, 30_000);

  afterAll(async () => {
    await admin?.end();
  });

  it("forces tenant RLS and denies direct application access to all review evidence tables", async () => {
    const result = await admin.query<{
      table_name: string;
      rls_enabled: boolean;
      rls_forced: boolean;
      can_select: boolean;
      can_insert: boolean;
      can_update: boolean;
      can_delete: boolean;
    }>(
      `SELECT c.relname AS table_name,
              c.relrowsecurity AS rls_enabled,
              c.relforcerowsecurity AS rls_forced,
              has_table_privilege('infinyx_app', c.oid, 'SELECT') AS can_select,
              has_table_privilege('infinyx_app', c.oid, 'INSERT') AS can_insert,
              has_table_privilege('infinyx_app', c.oid, 'UPDATE') AS can_update,
              has_table_privilege('infinyx_app', c.oid, 'DELETE') AS can_delete
         FROM pg_catalog.pg_class c
        WHERE c.relnamespace = 'public'::regnamespace
          AND c.relname = ANY($1::text[])
        ORDER BY c.relname`,
      [[
        "rinovyx_order_reviews",
        "rinovyx_order_review_events",
        "rinovyx_order_review_seller_responses",
        "rinovyx_order_review_reports"
      ]]
    );

    expect(result.rows).toHaveLength(4);
    for (const row of result.rows) {
      expect(row).toMatchObject({
        rls_enabled: true,
        rls_forced: true,
        can_select: false,
        can_insert: false,
        can_update: false,
        can_delete: false
      });
    }
  });

  it("keeps the review SECURITY DEFINER executor non-login and without schema creation rights", async () => {
    const result = await admin.query<{
      can_login: boolean;
      superuser: boolean;
      create_db: boolean;
      create_role: boolean;
      replication: boolean;
      bypass_rls: boolean;
      schema_create: boolean;
      app_is_member: boolean;
    }>(
      `SELECT role.rolcanlogin AS can_login,
              role.rolsuper AS superuser,
              role.rolcreatedb AS create_db,
              role.rolcreaterole AS create_role,
              role.rolreplication AS replication,
              role.rolbypassrls AS bypass_rls,
              has_schema_privilege(role.rolname, 'public', 'CREATE') AS schema_create,\n              pg_has_role('infinyx_app', role.rolname, 'MEMBER') AS app_is_member
         FROM pg_catalog.pg_roles role
        WHERE role.rolname = 'infinyx_rinovyx_review_executor'`
    );

    expect(result.rows).toEqual([{
      can_login: false,
      superuser: false,
      create_db: false,
      create_role: false,
      replication: false,
      bypass_rls: true,
      schema_create: false,
      app_is_member: false
    }]);
  });

  it("assigns every review capability to the isolated executor and grants execution only through the app boundary", async () => {
    const expected = [
      "platform_list_order_reviews(uuid,integer,uuid)",
      "platform_moderate_order_review(uuid,uuid,text,text,uuid)",
      "platform_record_review_authorization_denial(uuid,text,uuid)",
      "rinovyx_get_public_order_review_eligibility(bytea)",
      "rinovyx_list_public_store_reviews(text,integer)",
      "rinovyx_list_seller_order_reviews(text,integer)",
      "rinovyx_report_public_order_review(bytea,uuid,text,text)",
      "rinovyx_respond_to_order_review(text,uuid,text,text)",
      "rinovyx_submit_order_review(bytea,integer,integer,integer,integer,text,text)"
    ];
    const result = await admin.query<{
      signature: string;
      security_definer: boolean;
      owner: string;
      app_can_execute: boolean;
      public_can_execute: boolean;
    }>(
      `SELECT replace(p.oid::regprocedure::text, ' ', '') AS signature,
              p.prosecdef AS security_definer,
              pg_get_userbyid(p.proowner) AS owner,
              has_function_privilege('infinyx_app', p.oid, 'EXECUTE') AS app_can_execute,
              EXISTS (
                SELECT 1
                  FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) privilege
                 WHERE privilege.grantee = 0
                   AND privilege.privilege_type = 'EXECUTE'
              ) AS public_can_execute
         FROM pg_catalog.pg_proc p
         JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = ANY($1::text[])
        ORDER BY signature`,
      [[
        "platform_list_order_reviews",
        "platform_moderate_order_review",
        "platform_record_review_authorization_denial",
        "rinovyx_get_public_order_review_eligibility",
        "rinovyx_list_public_store_reviews",
        "rinovyx_list_seller_order_reviews",
        "rinovyx_report_public_order_review",
        "rinovyx_respond_to_order_review",
        "rinovyx_submit_order_review"
      ]]
    );

    expect(result.rows.map(row => row.signature)).toEqual(expected);
    for (const row of result.rows) {
      expect(row).toMatchObject({
        security_definer: true,
        owner: "infinyx_rinovyx_review_executor",
        app_can_execute: true,
        public_can_execute: false
      });
    }
  });

  it("installs immutable evidence triggers for reviews, events, seller responses and reports", async () => {
    const result = await admin.query<{ table_name: string; trigger_name: string; definition: string }>(
      `SELECT relation.relname AS table_name,
              trigger.tgname AS trigger_name,
              pg_get_triggerdef(trigger.oid) AS definition
         FROM pg_catalog.pg_trigger trigger
         JOIN pg_catalog.pg_class relation ON relation.oid = trigger.tgrelid
        WHERE NOT trigger.tgisinternal
          AND trigger.tgname = ANY($1::text[])
        ORDER BY relation.relname`,
      [[
        "rinovyx_order_reviews_immutable",
        "rinovyx_order_review_events_immutable",
        "rinovyx_order_review_seller_responses_immutable",
        "rinovyx_order_review_reports_immutable"
      ]]
    );

    expect(result.rows).toHaveLength(4);
    for (const row of result.rows) {
      expect(row.definition).toMatch(/BEFORE (?:UPDATE OR DELETE|DELETE OR UPDATE)/u);
    }
  });
});
