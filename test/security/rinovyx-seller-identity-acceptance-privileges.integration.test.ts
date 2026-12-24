import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX seller identity and contract acceptance PostgreSQL security boundary", () => {
  let admin: Pool;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("PostgreSQL integration database URL is required.");
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 2 });
  }, 30_000);

  afterAll(async () => {
    await admin?.end();
  });

  it("uses non-login, non-superuser, non-creatable BYPASSRLS owners for the two narrow SECURITY DEFINER writers", async () => {
    const result = await admin.query<{
      role_name: string;
      can_login: boolean;
      superuser: boolean;
      bypass_rls: boolean;
      create_db: boolean;
      create_role: boolean;
      replication: boolean;
      owns_identity_writer: boolean;
      owns_terms_writer: boolean;
    }>(
      `SELECT role.rolname AS role_name,
              role.rolcanlogin AS can_login,
              role.rolsuper AS superuser,
              role.rolbypassrls AS bypass_rls,
              role.rolcreatedb AS create_db,
              role.rolcreaterole AS create_role,
              role.rolreplication AS replication,
              role.rolname = pg_get_userbyid(identity_writer.proowner) AS owns_identity_writer,
              role.rolname = pg_get_userbyid(terms_writer.proowner) AS owns_terms_writer
         FROM pg_catalog.pg_roles role
         CROSS JOIN pg_catalog.pg_proc identity_writer
         CROSS JOIN pg_catalog.pg_proc terms_writer
        WHERE role.rolname IN ('infinyx_seller_identity_executor','infinyx_seller_terms_executor')
          AND identity_writer.oid='public.platform_record_seller_identity_verification(uuid,text,uuid,text,text,text)'::regprocedure
          AND terms_writer.oid='public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz)'::regprocedure
        ORDER BY role.rolname`
    );
    expect(result.rows).toHaveLength(2);
    for (const row of result.rows) {
      expect(row).toMatchObject({
        can_login: false,
        superuser: false,
        bypass_rls: true,
        create_db: false,
        create_role: false,
        replication: false
      });
    }
    expect(result.rows.find(row => row.role_name === "infinyx_seller_identity_executor"))
      .toMatchObject({ owns_identity_writer: true, owns_terms_writer: false });
    expect(result.rows.find(row => row.role_name === "infinyx_seller_terms_executor"))
      .toMatchObject({ owns_identity_writer: false, owns_terms_writer: true });
  });

  it("keeps direct application writes disabled and exposes only the intended SECURITY DEFINER entry points", async () => {
    const result = await admin.query<{
      app_can_insert_identity: boolean;
      app_can_update_identity: boolean;
      app_can_delete_identity: boolean;
      app_can_insert_acceptance: boolean;
      app_can_execute_identity_writer: boolean;
      app_can_execute_terms_writer: boolean;
      identity_executor_can_insert_reference: boolean;
      identity_executor_can_update: boolean;
      terms_executor_can_insert_acceptance: boolean;
      terms_executor_can_select: boolean;
      app_identity_executor_member: boolean;
      app_terms_executor_member: boolean;
    }>(
      `SELECT
         has_any_column_privilege('infinyx_app','public.rinovyx_seller_identity_verifications','INSERT') AS app_can_insert_identity,
         has_any_column_privilege('infinyx_app','public.rinovyx_seller_identity_verifications','UPDATE') AS app_can_update_identity,
         has_table_privilege('infinyx_app','public.rinovyx_seller_identity_verifications','DELETE') AS app_can_delete_identity,
         has_any_column_privilege('infinyx_app','public.rinovyx_store_deposit_terms_acceptances','INSERT') AS app_can_insert_acceptance,
         has_function_privilege('infinyx_app','public.platform_record_seller_identity_verification(uuid,text,uuid,text,text,text)','EXECUTE') AS app_can_execute_identity_writer,
         has_function_privilege('infinyx_app','public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz)','EXECUTE') AS app_can_execute_terms_writer,
         has_column_privilege('infinyx_seller_identity_executor','public.rinovyx_seller_identity_verifications','verification_ref','INSERT') AS identity_executor_can_insert_reference,
         has_table_privilege('infinyx_seller_identity_executor','public.rinovyx_seller_identity_verifications','UPDATE') AS identity_executor_can_update,
         has_column_privilege('infinyx_seller_terms_executor','public.rinovyx_store_deposit_terms_acceptances','acceptance_id','INSERT') AS terms_executor_can_insert_acceptance,
         has_table_privilege('infinyx_seller_terms_executor','public.rinovyx_store_deposit_terms_acceptances','SELECT') AS terms_executor_can_select,
         pg_has_role('infinyx_app','infinyx_seller_identity_executor','MEMBER') AS app_identity_executor_member,
         pg_has_role('infinyx_app','infinyx_seller_terms_executor','MEMBER') AS app_terms_executor_member`
    );
    expect(result.rows[0]).toEqual({
      app_can_insert_identity: false,
      app_can_update_identity: false,
      app_can_delete_identity: false,
      app_can_insert_acceptance: false,
      app_can_execute_identity_writer: true,
      app_can_execute_terms_writer: true,
      identity_executor_can_insert_reference: true,
      identity_executor_can_update: false,
      terms_executor_can_insert_acceptance: true,
      terms_executor_can_select: false,
      app_identity_executor_member: false,
      app_terms_executor_member: false
    });
  });

  it("forces RLS and protects identity evidence from update and delete", async () => {
    const result = await admin.query<{
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      immutable_trigger: boolean;
      rls_policy: boolean;
    }>(
      `SELECT relation.relrowsecurity,
              relation.relforcerowsecurity,
              EXISTS (
                SELECT 1 FROM pg_catalog.pg_trigger trigger_row
                 WHERE trigger_row.tgrelid=relation.oid
                   AND trigger_row.tgname='rinovyx_seller_identity_verifications_immutable'
                   AND NOT trigger_row.tgisinternal
              ) AS immutable_trigger,
              EXISTS (
                SELECT 1 FROM pg_catalog.pg_policies policy
                 WHERE policy.schemaname='public'
                   AND policy.tablename='rinovyx_seller_identity_verifications'
                   AND policy.policyname='rinovyx_seller_identity_verification_tenant_read'
              ) AS rls_policy
         FROM pg_catalog.pg_class relation
         WHERE relation.oid='public.rinovyx_seller_identity_verifications'::regclass`
    );
    expect(result.rows[0]).toEqual({
      relrowsecurity: true,
      relforcerowsecurity: true,
      immutable_trigger: true,
      rls_policy: true
    });
  });
});
