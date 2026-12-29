import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertRinaWorkerDatabaseReadiness } from "../../src/core/rinovyx-rina-worker-readiness.js";

const enabled = Boolean(process.env.DATABASE_URL);
const describePostgres = enabled ? describe : describe.skip;

describePostgres("RINOVYX Rina worker executor PostgreSQL integration", () => {
  let adminPool: Pool | null = null;
  let fixtureClient: Awaited<ReturnType<Pool["connect"]>> | null = null;
  let tenantId = "";
  let userId = "";
  let productId = "";
  let sourceKey = "";
  let approvalReference = "";

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const adminRole = await adminPool.query<{ is_superuser: boolean }>(
      "SELECT rolsuper AS is_superuser FROM pg_catalog.pg_roles WHERE rolname = current_user"
    );
    if (adminRole.rows[0]?.is_superuser !== true) {
      throw new Error("Rina worker PostgreSQL integration requires a disposable superuser test database.");
    }

    tenantId = `rina-it-${randomUUID()}`;
    userId = randomUUID();
    productId = randomUUID();
    approvalReference = `ci-rina-worker-${randomUUID()}`;

    const existingSources = await adminPool.query<{ source_key: string }>(
      "SELECT source_key FROM public.rinovyx_rina_prospect_sources"
    );
    const used = new Set(existingSources.rows.map(row => row.source_key));
    sourceKey = ["web", "instagram", "facebook", "tiktok", "telegram", "linkedin"]
      .find(candidate => !used.has(candidate)) ?? "";
    if (!sourceKey) {
      throw new Error("Rina worker integration requires one unused approved-source key in the disposable test database.");
    }

    fixtureClient = await adminPool.connect();
    try {
      await fixtureClient.query("BEGIN");
      await fixtureClient.query("INSERT INTO public.users (id) VALUES ($1)", [userId]);
      await fixtureClient.query(
        "INSERT INTO public.tenants (id, name, business_description, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, $3, 'IRR', 2)",
        [tenantId, "Rina Worker Integration Store", "Isolated database integration fixture."]
      );
      await fixtureClient.query(
        `INSERT INTO public.products
          (product_id, tenant_id, name, price_minor_units, category_code, stock_quantity, availability_status)
         VALUES ($1, $2, $3, $4, $5, $6, 'active')`,
        [productId, tenantId, "Rina Worker Test Product", 12500, "home_kitchen", 5]
      );
      await fixtureClient.query(
        `INSERT INTO public.rinovyx_rina_prospect_preferences
          (tenant_id, user_id, enabled, discovery_modes)
         VALUES ($1, $2, true, ARRAY['related_pages']::text[])`,
        [tenantId, userId]
      );
      await fixtureClient.query(
        `INSERT INTO public.rinovyx_rina_prospect_sources
          (source_key, enabled, allowed_modes, approval_reference, approval_expires_at,
           secret_reference_name, max_results_per_request, global_daily_request_limit,
           tenant_daily_request_limit, health_state, config_revision)
         VALUES ($1, true, ARRAY['related_pages']::text[], $2, clock_timestamp() + interval '1 day',
                 NULL, 5, 100, 10, 'healthy', 1)`,
        [sourceKey, approvalReference]
      );
    } catch (error) {
      await fixtureClient.query("ROLLBACK");
      fixtureClient.release(true);
      fixtureClient = null;
      throw error;
    }
  }, 30_000);

  afterAll(async () => {
    if (fixtureClient) {
      try {
        await fixtureClient.query("ROLLBACK");
      } catch {
        // The connection is destroyed below; all fixture writes remain uncommitted.
      }
      fixtureClient.release(true);
      fixtureClient = null;
    }
    if (adminPool) await adminPool.end();
  }, 30_000);

  it("keeps the login and executor roles isolated with only the intended function and metadata access", async () => {
    if (!adminPool) throw new Error("PostgreSQL test pool was not initialized.");

    const roles = await adminPool.query<{
      worker_login: boolean;
      worker_noinherit: boolean;
      worker_nosuper: boolean;
      worker_nobypassrls: boolean;
      worker_nocreatedb: boolean;
      worker_nocreaterole: boolean;
      worker_noreplication: boolean;
      worker_connection_limit: number;
      executor_nologin: boolean;
      executor_noinherit: boolean;
      executor_nosuper: boolean;
      executor_nobypassrls: boolean;
      executor_nocreatedb: boolean;
      executor_nocreaterole: boolean;
      executor_noreplication: boolean;
    }>(`
      SELECT w.rolcanlogin AS worker_login,
             NOT w.rolinherit AS worker_noinherit,
             NOT w.rolsuper AS worker_nosuper,
             NOT w.rolbypassrls AS worker_nobypassrls,
             NOT w.rolcreatedb AS worker_nocreatedb,
             NOT w.rolcreaterole AS worker_nocreaterole,
             NOT w.rolreplication AS worker_noreplication,
             w.rolconnlimit AS worker_connection_limit,
             NOT e.rolcanlogin AS executor_nologin,
             NOT e.rolinherit AS executor_noinherit,
             NOT e.rolsuper AS executor_nosuper,
             NOT e.rolbypassrls AS executor_nobypassrls,
             NOT e.rolcreatedb AS executor_nocreatedb,
             NOT e.rolcreaterole AS executor_nocreaterole,
             NOT e.rolreplication AS executor_noreplication
        FROM pg_catalog.pg_roles w
        CROSS JOIN pg_catalog.pg_roles e
       WHERE w.rolname = 'rinovyx_rina_worker'
         AND e.rolname = 'infinyx_rina_worker_executor'
    `);
    expect(roles.rows).toHaveLength(1);
    expect(roles.rows[0]).toMatchObject({
      worker_login: true,
      worker_noinherit: true,
      worker_nosuper: true,
      worker_nobypassrls: true,
      worker_nocreatedb: true,
      worker_nocreaterole: true,
      worker_noreplication: true,
      worker_connection_limit: 2,
      executor_nologin: true,
      executor_noinherit: true,
      executor_nosuper: true,
      executor_nobypassrls: true,
      executor_nocreatedb: true,
      executor_nocreaterole: true,
      executor_noreplication: true
    });

    const memberships = await adminPool.query<{ count: string }>(`
      SELECT count(*)::text AS count
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles member_role ON member_role.oid = m.member
        JOIN pg_catalog.pg_roles granted_role ON granted_role.oid = m.roleid
        JOIN pg_catalog.pg_roles grantor_role ON grantor_role.oid = m.grantor
       WHERE (
         member_role.rolname IN ('rinovyx_rina_worker','infinyx_rina_worker_executor')
         OR granted_role.rolname IN ('rinovyx_rina_worker','infinyx_rina_worker_executor')
       )
         AND NOT (
           member_role.rolname = 'rinovyx_migrator'
           AND granted_role.rolname IN ('rinovyx_rina_worker','infinyx_rina_worker_executor')
           AND grantor_role.rolsuper = true
           AND m.admin_option = true
           AND m.set_option = false
           AND m.inherit_option = false
         )
    `);
    expect(Number(memberships.rows[0]?.count)).toBe(0);

    const functions = await adminPool.query<{
      wrong_owner: string;
      public_execute: string;
      worker_unexpected_execute: string;
      worker_target_execute: boolean;
      worker_ingest_execute: boolean;
      worker_reserve_execute: boolean;
      worker_outcome_execute: boolean;
      worker_base_reserve_execute: boolean;
      worker_base_outcome_execute: boolean;
      runtime_execute_count: string;
      app_execute_count: string;
    }>(`
      WITH f AS (
        SELECT p.oid, p.proname, pg_catalog.pg_get_userbyid(p.proowner) AS owner
          FROM pg_catalog.pg_proc p
          JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND p.oid IN (
             'public.rinovyx_rina_worker_list_targets(integer)'::regprocedure,
             'public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)'::regprocedure,
             'public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid)'::regprocedure,
             'public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint)'::regprocedure,
             'public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)'::regprocedure,
             'public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)'::regprocedure
           )
      )
      SELECT count(*) FILTER (WHERE owner <> 'infinyx_rina_worker_executor')::text AS wrong_owner,
             count(*) FILTER (
               WHERE EXISTS (
                 SELECT 1 FROM pg_catalog.aclexplode(
                   COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
                 ) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
               )
             )::text AS public_execute,
             count(*) FILTER (
               WHERE p.prosecdef
                 AND pg_catalog.has_function_privilege('rinovyx_rina_worker',p.oid,'EXECUTE')
                 AND p.oid NOT IN (
                   'public.rinovyx_rina_worker_list_targets(integer)'::regprocedure,
                   'public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)'::regprocedure,
                   'public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)'::regprocedure,
                   'public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)'::regprocedure
                 )
             )::text AS worker_unexpected_execute,
             pg_catalog.has_function_privilege('rinovyx_rina_worker','public.rinovyx_rina_worker_list_targets(integer)','EXECUTE') AS worker_target_execute,
             pg_catalog.has_function_privilege('rinovyx_rina_worker','public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)','EXECUTE') AS worker_ingest_execute,
             pg_catalog.has_function_privilege('rinovyx_rina_worker','public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)','EXECUTE') AS worker_reserve_execute,
             pg_catalog.has_function_privilege('rinovyx_rina_worker','public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)','EXECUTE') AS worker_outcome_execute,
             pg_catalog.has_function_privilege('rinovyx_rina_worker','public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid)','EXECUTE') AS worker_base_reserve_execute,
             pg_catalog.has_function_privilege('rinovyx_rina_worker','public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint)','EXECUTE') AS worker_base_outcome_execute,
             (SELECT count(*)::text FROM f WHERE pg_catalog.has_function_privilege('rinovyx_runtime',f.oid,'EXECUTE')) AS runtime_execute_count,
             (SELECT count(*)::text FROM f WHERE pg_catalog.has_function_privilege('infinyx_app',f.oid,'EXECUTE')) AS app_execute_count
        FROM f JOIN pg_catalog.pg_proc p ON p.oid = f.oid
    `);
    expect(functions.rows[0]?.wrong_owner).toBe("0");
    expect(functions.rows[0]?.public_execute).toBe("0");
    expect(functions.rows[0]?.worker_unexpected_execute).toBe("0");
    expect(functions.rows[0]?.worker_target_execute).toBe(true);
    expect(functions.rows[0]?.worker_ingest_execute).toBe(true);
    expect(functions.rows[0]?.worker_reserve_execute).toBe(true);
    expect(functions.rows[0]?.worker_outcome_execute).toBe(true);
    expect(functions.rows[0]?.worker_base_reserve_execute).toBe(false);
    expect(functions.rows[0]?.worker_base_outcome_execute).toBe(false);
    expect(functions.rows[0]?.runtime_execute_count).toBe("0");
    expect(functions.rows[0]?.app_execute_count).toBe("0");

    const privileges = await adminPool.query<{
      source_table_select: boolean;
      source_key_select: boolean;
      source_config_select: boolean;
      products_select: boolean;
      preferences_select: boolean;
      tenants_select: boolean;
      leads_select: boolean;
      events_select: boolean;
      usage_select: boolean;
      retry_state_select: boolean;
      executor_membership_table_select: boolean;
      executor_membership_tenant_id_select: boolean;
      executor_membership_internal_user_id_select: boolean;
      executor_membership_status_select: boolean;
      executor_membership_role_select: boolean;
      executor_leads_table_select: boolean;
      executor_leads_table_insert: boolean;
      executor_leads_table_update: boolean;
      executor_events_table_insert: boolean;
      source_update: boolean;
      any_sequence_privilege: boolean;
      worker_can_connect: boolean;
      worker_can_create_schema: boolean;
      executor_can_create_schema: boolean;
    }>(`
      SELECT pg_catalog.has_database_privilege('rinovyx_rina_worker',current_database(),'CONNECT') AS worker_can_connect,
             pg_catalog.has_schema_privilege('rinovyx_rina_worker','public','CREATE') AS worker_can_create_schema,
             pg_catalog.has_schema_privilege('infinyx_rina_worker_executor','public','CREATE') AS executor_can_create_schema,
             pg_catalog.has_table_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','SELECT') AS source_table_select,
             pg_catalog.has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','source_key','SELECT') AS source_key_select,
             pg_catalog.has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','secret_reference_name','SELECT') AS source_config_select,
             pg_catalog.has_table_privilege('rinovyx_rina_worker','public.products','SELECT') AS products_select,
             pg_catalog.has_table_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_preferences','SELECT') AS preferences_select,
             pg_catalog.has_table_privilege('rinovyx_rina_worker','public.tenants','SELECT') AS tenants_select,
             pg_catalog.has_table_privilege('rinovyx_rina_worker','public.rinovyx_rina_leads','SELECT') AS leads_select,
             pg_catalog.has_table_privilege('rinovyx_rina_worker','public.rinovyx_rina_lead_events','SELECT') AS events_select,
             pg_catalog.has_table_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_usage_events','SELECT') AS usage_select,
             pg_catalog.has_table_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_source_retry_state','SELECT') AS retry_state_select,
             pg_catalog.has_table_privilege('infinyx_rina_worker_executor','public.tenant_memberships','SELECT') AS executor_membership_table_select,
             pg_catalog.has_column_privilege('infinyx_rina_worker_executor','public.tenant_memberships','tenant_id','SELECT') AS executor_membership_tenant_id_select,
             pg_catalog.has_column_privilege('infinyx_rina_worker_executor','public.tenant_memberships','internal_user_id','SELECT') AS executor_membership_internal_user_id_select,
             pg_catalog.has_column_privilege('infinyx_rina_worker_executor','public.tenant_memberships','status','SELECT') AS executor_membership_status_select,
             pg_catalog.has_column_privilege('infinyx_rina_worker_executor','public.tenant_memberships','role','SELECT') AS executor_membership_role_select,
             pg_catalog.has_table_privilege('infinyx_rina_worker_executor','public.rinovyx_rina_leads','SELECT') AS executor_leads_table_select,
             pg_catalog.has_table_privilege('infinyx_rina_worker_executor','public.rinovyx_rina_leads','INSERT') AS executor_leads_table_insert,
             pg_catalog.has_table_privilege('infinyx_rina_worker_executor','public.rinovyx_rina_leads','UPDATE') AS executor_leads_table_update,
             pg_catalog.has_table_privilege('infinyx_rina_worker_executor','public.rinovyx_rina_lead_events','INSERT') AS executor_events_table_insert,
             pg_catalog.has_column_privilege('rinovyx_rina_worker','public.rinovyx_rina_prospect_sources','enabled','UPDATE') AS source_update,
             EXISTS (
               SELECT 1 FROM pg_catalog.pg_class c
               JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
                WHERE n.nspname='public' AND c.relkind='S'
                  AND (pg_catalog.has_sequence_privilege('rinovyx_rina_worker',c.oid,'USAGE')
                    OR pg_catalog.has_sequence_privilege('rinovyx_rina_worker',c.oid,'SELECT')
                    OR pg_catalog.has_sequence_privilege('rinovyx_rina_worker',c.oid,'UPDATE'))
             ) AS any_sequence_privilege
    `);
    expect(privileges.rows[0]).toMatchObject({
      worker_can_connect: true,
      worker_can_create_schema: false,
      executor_can_create_schema: false,
      source_table_select: false,
      source_key_select: true,
      source_config_select: true,
      products_select: false,
      preferences_select: false,
      tenants_select: false,
      leads_select: false,
      events_select: false,
      usage_select: false,
      retry_state_select: false,
      executor_membership_table_select: false,
      executor_membership_tenant_id_select: true,
      executor_membership_internal_user_id_select: true,
      executor_membership_status_select: true,
      executor_membership_role_select: false,
      executor_leads_table_select: true,
      executor_leads_table_insert: true,
      executor_leads_table_update: true,
      executor_events_table_insert: true,
      source_update: false,
      any_sequence_privilege: false
    });
  }, 30_000);

  it("executes Rina APIs under the dedicated worker session and preserves RLS and consent checks", async () => {
    if (!fixtureClient) throw new Error("Rina worker fixture transaction was not initialized.");
    const client = fixtureClient;
    try {
      await client.query("SET SESSION AUTHORIZATION rinovyx_rina_worker");
      const identity = await client.query<{ current_user: string; session_user: string }>(
        "SELECT current_user, session_user"
      );
      expect(identity.rows[0]).toEqual({
        current_user: "rinovyx_rina_worker",
        session_user: "rinovyx_rina_worker"
      });

      // Exercise the exact startup gate used by server.ts under the worker identity.
      await assertRinaWorkerDatabaseReadiness(client);

      const source = await client.query<{ source_key: string; enabled: boolean; health_state: string }>(
        `SELECT source_key, enabled, health_state, allowed_modes, approval_reference,
                approval_expires_at, secret_reference_name, max_results_per_request,
                global_daily_request_limit, tenant_daily_request_limit, config_revision
           FROM public.rinovyx_rina_prospect_sources
          WHERE source_key = $1`,
        [sourceKey]
      );
      expect(source.rows).toHaveLength(1);
      expect(source.rows[0]).toMatchObject({
        source_key: sourceKey,
        enabled: true,
        health_state: "healthy"
      });

      const directAccess = await client.query<{
        can_read_products: boolean;
        can_read_preferences: boolean;
        can_read_leads: boolean;
        can_read_events: boolean;
      }>(`
        SELECT pg_catalog.has_table_privilege(current_user,'public.products','SELECT') AS can_read_products,
               pg_catalog.has_table_privilege(current_user,'public.rinovyx_rina_prospect_preferences','SELECT') AS can_read_preferences,
               pg_catalog.has_table_privilege(current_user,'public.rinovyx_rina_leads','SELECT') AS can_read_leads,
               pg_catalog.has_table_privilege(current_user,'public.rinovyx_rina_lead_events','SELECT') AS can_read_events
      `);
      expect(directAccess.rows[0]).toEqual({
        can_read_products: false,
        can_read_preferences: false,
        can_read_leads: false,
        can_read_events: false
      });

      const targets = await client.query<{ tenant_id: string; user_id: string }>(
        "SELECT tenant_id, user_id FROM public.rinovyx_rina_worker_list_targets($1)",
        [100]
      );
      expect(targets.rows.some(row => row.tenant_id === tenantId && row.user_id === userId)).toBe(true);

      const signal = {
        source: sourceKey,
        fingerprint: "a".repeat(64),
        publicUrl: "https://example.test/public-product-intent",
        observedAt: new Date().toISOString(),
        intent: "looking_to_buy",
        categoryMatch: "exact",
        sellerCanFulfil: true,
        explicitBusinessContactInvitation: false,
        score: 80,
        priority: "high",
        reasons: ["product_match"]
      };
      const ingested = await client.query<{ inserted: number; refreshed: number }>(
        "SELECT * FROM public.rinovyx_rina_worker_ingest_prospects($1, $2, $3::jsonb)",
        [tenantId, userId, JSON.stringify([signal])]
      );
      expect(ingested.rows[0]).toMatchObject({ inserted: 1, refreshed: 0 });

      const requestId = randomUUID();
      const reservation = await client.query<{ reserved: boolean }>(
        "SELECT public.reserve_rinovyx_rina_prospect_source_usage_with_retry($1,$2,$3,$4,$5) AS reserved",
        [sourceKey, tenantId, userId, "related_pages", requestId]
      );
      expect(reservation.rows[0]?.reserved).toBe(true);

      await client.query(
        "SELECT public.record_rinovyx_rina_prospect_source_result_with_retry($1,$2,$3,$4,$5,$6,$7::smallint)",
        [sourceKey, tenantId, userId, "related_pages", requestId, "succeeded", 1]
      );
    } finally {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The connection is destroyed below if a test query left it aborted.
      }
      client.release(true);
      fixtureClient = null;
    }
  }, 30_000);
});
