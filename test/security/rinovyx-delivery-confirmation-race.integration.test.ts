import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresPool } from "../../src/persistence/postgres-pool.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX retired delivery-confirmation PostgreSQL integration", () => {
  let pool: ReturnType<typeof createPostgresPool>;

  beforeAll(() => {
    pool = createPostgresPool({
      DATABASE_URL: databaseUrl!,
      DATABASE_SSL: "disable",
      NODE_ENV: "test"
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("makes automatic deadline confirmation and delivery-based commission settlement no-ops", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () =>
      pool.query<{ processed: number; settled: boolean }>(`
        SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100) AS processed,
               public.rinovyx_try_settle_commission('retired-delivery-test', gen_random_uuid()) AS settled
      `)
    ));
    for (const result of results) {
      expect(result.rows[0]).toEqual({ processed: 0, settled: false });
    }
  });

  it("removes the delivery settlement trigger and transition trigger function", async () => {
    const result = await pool.query<{
      trigger_exists: boolean;
      transition_function_absent: boolean;
      settlement_definition: string;
    }>(`
      SELECT
        EXISTS (
          SELECT 1 FROM pg_trigger
           WHERE tgrelid = 'public.rinovyx_delivery_confirmation_workflows'::regclass
             AND tgname = 'rinovyx_delivery_commission_settlement'
             AND NOT tgisinternal
        ) AS trigger_exists,
        to_regprocedure('public.rinovyx_settle_after_delivery_transition()') IS NULL AS transition_function_absent,
        pg_get_functiondef('public.rinovyx_try_settle_commission(text,uuid)'::regprocedure) AS settlement_definition
    `);
    expect(result.rows[0]?.trigger_exists).toBe(false);
    expect(result.rows[0]?.transition_function_absent).toBe(true);
    expect(result.rows[0]?.settlement_definition.replace(/\\s+/gu, " ").toLowerCase()).toContain("return false");
  });

  it("revokes legacy delivery and settlement entry points from app and worker roles", async () => {
    const result = await pool.query<{
      app_notice: boolean;
      app_buyer_response: boolean;
      app_auto_confirm: boolean;
      app_settlement_recovery: boolean;
      app_try_settle: boolean;
      worker_notice: boolean;
      worker_buyer_response: boolean;
      worker_auto_confirm: boolean;
      worker_settlement_recovery: boolean;
      worker_try_settle: boolean;
    }>(`
      SELECT
        has_function_privilege('infinyx_app', 'public.rinovyx_record_delivery_notice(uuid,text)', 'EXECUTE') AS app_notice,
        has_function_privilege('infinyx_app', 'public.rinovyx_submit_buyer_delivery_response(bytea,text,text)', 'EXECUTE') AS app_buyer_response,
        has_function_privilege('infinyx_app', 'public.rinovyx_auto_confirm_expired_delivery_windows(integer)', 'EXECUTE') AS app_auto_confirm,
        has_function_privilege('infinyx_app', 'public.rinovyx_process_pending_commission_settlements(integer)', 'EXECUTE') AS app_settlement_recovery,
        has_function_privilege('infinyx_app', 'public.rinovyx_try_settle_commission(text,uuid)', 'EXECUTE') AS app_try_settle,
        has_function_privilege('rinovyx_financial_worker', 'public.rinovyx_record_delivery_notice(uuid,text)', 'EXECUTE') AS worker_notice,
        has_function_privilege('rinovyx_financial_worker', 'public.rinovyx_submit_buyer_delivery_response(bytea,text,text)', 'EXECUTE') AS worker_buyer_response,
        has_function_privilege('rinovyx_financial_worker', 'public.rinovyx_auto_confirm_expired_delivery_windows(integer)', 'EXECUTE') AS worker_auto_confirm,
        has_function_privilege('rinovyx_financial_worker', 'public.rinovyx_process_pending_commission_settlements(integer)', 'EXECUTE') AS worker_settlement_recovery,
        has_function_privilege('rinovyx_financial_worker', 'public.rinovyx_try_settle_commission(text,uuid)', 'EXECUTE') AS worker_try_settle
    `);
    expect(result.rows).toEqual([{
      app_notice: false,
      app_buyer_response: false,
      app_auto_confirm: false,
      app_settlement_recovery: false,
      app_try_settle: false,
      worker_notice: false,
      worker_buyer_response: false,
      worker_auto_confirm: false,
      worker_settlement_recovery: false,
      worker_try_settle: false
    }]);
  });

  it("retains workflow and ledger tables as historical evidence", async () => {
    const result = await pool.query<{ workflows: boolean; delivery_events: boolean; ledger_events: boolean; journals: boolean }>(`
      SELECT
        to_regclass('public.rinovyx_delivery_confirmation_workflows') IS NOT NULL AS workflows,
        to_regclass('public.rinovyx_delivery_confirmation_events') IS NOT NULL AS delivery_events,
        to_regclass('public.rinovyx_deposit_ledger_events') IS NOT NULL AS ledger_events,
        to_regclass('public.rinovyx_financial_journal_batches') IS NOT NULL AS journals
    `);
    expect(result.rows).toEqual([{
      workflows: true,
      delivery_events: true,
      ledger_events: true,
      journals: true
    }]);
  });
});
