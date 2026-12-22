import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX current V1 does not run the superseded two-hour settlement", () => {
  let admin: Pool;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("PostgreSQL integration database URL is required.");
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 3 });
  }, 30_000);

  afterAll(async () => {
    await admin?.end();
  });

  it("revokes the retired application and worker entry points", async () => {
    const privileges = await admin.query<{
      app_delivery_notice: boolean;
      app_buyer_response: boolean;
      app_timeout_worker: boolean;
      worker_commission_recovery: boolean;
    }>(
      `SELECT
         has_function_privilege('infinyx_app',
           'public.rinovyx_record_delivery_notice(uuid,text)', 'EXECUTE') AS app_delivery_notice,
         has_function_privilege('infinyx_app',
           'public.rinovyx_submit_buyer_delivery_response(bytea,text,text)', 'EXECUTE') AS app_buyer_response,
         has_function_privilege('infinyx_app',
           'public.rinovyx_auto_confirm_expired_delivery_windows(integer)', 'EXECUTE') AS app_timeout_worker,
         has_function_privilege('rinovyx_financial_worker',
           'public.rinovyx_process_pending_commission_settlements(integer)', 'EXECUTE') AS worker_commission_recovery`
    );
    expect(privileges.rows).toEqual([{
      app_delivery_notice: false,
      app_buyer_response: false,
      app_timeout_worker: false,
      worker_commission_recovery: false
    }]);
  });

  it("keeps the legacy commission settlement function as a fail-closed no-op", async () => {
    const result = await admin.query<{ definition: string }>(
      "SELECT pg_get_functiondef('public.rinovyx_try_settle_commission(text,uuid)'::regprocedure) AS definition"
    );
    const definition = result.rows[0]?.definition.replace(/\s+/gu, " ").toLowerCase() ?? "";
    expect(definition).toContain("return false");
    expect(definition).toContain("retired for current rinovyx v1");
    expect(definition).not.toContain("workflow_row");
    expect(definition).not.toContain("commission_settlement");
  });
});


describe("RINOVYX immediate buyer-deposit migration", () => {
  it("publishes the V7 policy digest and retires the old two-hour settlement path", () => {
    const migration = readFileSync(
      new URL("../../migrations/149_rinovyx_immediate_buyer_deposit_revenue.cjs", import.meta.url),
      "utf8"
    );
    expect(migration).toContain("'rinovyx-buyer-deposit-immediate-revenue-v1'");
    expect(migration).toContain("'322047a9aa94a331719a53303f8d4526500df899ddbb7e8d69c65a81cefdfdcc'");
    expect(migration).toContain("rinovyx-buyer-deposit-immediate-revenue-v1', 'apparel_bags_shoes', 700");
    expect(migration).toContain("rinovyx-buyer-deposit-immediate-revenue-v1', 'jewelry_accessories', 700");
    expect(migration).toContain("rinovyx-buyer-deposit-immediate-revenue-v1', 'home_kitchen_decor', 700");
    expect(migration).toContain("rinovyx-buyer-deposit-immediate-revenue-v1', 'handicrafts_art', 700");
    expect(migration).toContain("rinovyx-buyer-deposit-immediate-revenue-v1', 'beauty_personal_care', 700");
    expect(migration).toContain("rinovyx-buyer-deposit-immediate-revenue-v1', 'food_grocery', 700");
    expect(migration).toContain("rinovyx-buyer-deposit-immediate-revenue-v1', 'toys_children', 700");
    expect(migration).toContain("rinovyx-buyer-deposit-immediate-revenue-v1', 'books_stationery', 700");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)");
    expect(migration).toContain("RETURN false;");
    expect(migration).toContain("forward-only");
  });
});
