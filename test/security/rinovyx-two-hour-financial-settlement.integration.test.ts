import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresPool } from "../../src/persistence/postgres-pool.js";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX retired delivery-based financial settlement PostgreSQL integration", () => {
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

  it("revokes all application and worker entry points for the two-hour workflow", async () => {
    const result = await pool.query<{
      app_notice: boolean;
      app_buyer_response: boolean;
      app_auto_confirm: boolean;
      worker_notice: boolean;
      worker_buyer_response: boolean;
      worker_auto_confirm: boolean;
      worker_settlement_recovery: boolean;
      app_settlement_recovery: boolean;
      app_try_settle: boolean;
      worker_try_settle: boolean;
      auto_confirm_processed: number;
    }>(`
      SELECT
        has_function_privilege('infinyx_app', 'public.rinovyx_record_delivery_notice(uuid,text)', 'EXECUTE') AS app_notice,
        has_function_privilege('infinyx_app', 'public.rinovyx_submit_buyer_delivery_response(bytea,text,text)', 'EXECUTE') AS app_buyer_response,
        has_function_privilege('infinyx_app', 'public.rinovyx_auto_confirm_expired_delivery_windows(integer)', 'EXECUTE') AS app_auto_confirm,
        has_function_privilege('rinovyx_financial_worker', 'public.rinovyx_record_delivery_notice(uuid,text)', 'EXECUTE') AS worker_notice,
        has_function_privilege('rinovyx_financial_worker', 'public.rinovyx_submit_buyer_delivery_response(bytea,text,text)', 'EXECUTE') AS worker_buyer_response,
        has_function_privilege('rinovyx_financial_worker', 'public.rinovyx_auto_confirm_expired_delivery_windows(integer)', 'EXECUTE') AS worker_auto_confirm,
        has_function_privilege('rinovyx_financial_worker', 'public.rinovyx_process_pending_commission_settlements(integer)', 'EXECUTE') AS worker_settlement_recovery,
        has_function_privilege('infinyx_app', 'public.rinovyx_process_pending_commission_settlements(integer)', 'EXECUTE') AS app_settlement_recovery,
        has_function_privilege('infinyx_app', 'public.rinovyx_try_settle_commission(text,uuid)', 'EXECUTE') AS app_try_settle,
        has_function_privilege('rinovyx_financial_worker', 'public.rinovyx_try_settle_commission(text,uuid)', 'EXECUTE') AS worker_try_settle,
        public.rinovyx_auto_confirm_expired_delivery_windows(100) AS auto_confirm_processed
    `);
    expect(result.rows).toEqual([{
      app_notice: false,
      app_buyer_response: false,
      app_auto_confirm: false,
      worker_notice: false,
      worker_buyer_response: false,
      worker_auto_confirm: false,
      worker_settlement_recovery: false,
      app_settlement_recovery: false,
      app_try_settle: false,
      worker_try_settle: false,
      auto_confirm_processed: 0
    }]);
  });

  it("removes the delivery settlement trigger and leaves a fail-closed no-op", async () => {
    const result = await pool.query<{ trigger_exists: boolean; transition_function_absent: boolean; settle_definition: string }>(`
      SELECT
        EXISTS (
          SELECT 1 FROM pg_trigger
           WHERE tgrelid = 'public.rinovyx_delivery_confirmation_workflows'::regclass
             AND tgname = 'rinovyx_delivery_commission_settlement'
             AND NOT tgisinternal
        ) AS trigger_exists,
        to_regprocedure('public.rinovyx_settle_after_delivery_transition()') IS NULL AS transition_function_absent,
        pg_get_functiondef('public.rinovyx_try_settle_commission(text,uuid)'::regprocedure) AS settle_definition
    `);
    expect(result.rows[0]?.trigger_exists).toBe(false);
    expect(result.rows[0]?.transition_function_absent).toBe(true);
    expect(result.rows[0]?.settle_definition.replace(/\\s+/gu, " ").toLowerCase()).toContain("return false");
  });

  it("retains legacy workflow and ledger tables as historical evidence", async () => {
    const result = await pool.query<{ workflows: boolean; events: boolean; journals: boolean }>(`
      SELECT
        to_regclass('public.rinovyx_delivery_confirmation_workflows') IS NOT NULL AS workflows,
        to_regclass('public.rinovyx_deposit_ledger_events') IS NOT NULL AS events,
        to_regclass('public.rinovyx_financial_journal_batches') IS NOT NULL AS journals
    `);
    expect(result.rows).toEqual([{ workflows: true, events: true, journals: true }]);
  });

});
