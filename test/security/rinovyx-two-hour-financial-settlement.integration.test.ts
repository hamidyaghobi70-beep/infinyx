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


describe("RINOVYX immediate buyer-deposit migrations", () => {
  it("publishes the V7 seller contract, policy digest and all eight deposit rates", () => {
    const migration = readFileSync(
      new URL("../../migrations/149_rinovyx_immediate_buyer_deposit_revenue_policy.cjs", import.meta.url),
      "utf8"
    );
    expect(migration).toContain("'rinovyx-seller-deposit-immediate-v1'");
    expect(migration).toContain("'rinovyx-buyer-deposit-immediate-revenue-v1'");
    expect(migration).toContain("'322047a9aa94a331719a53303f8d4526500df899ddbb7e8d69c65a81cefdfdcc'");
    for (const category of [
      "apparel_bags_shoes", "jewelry_accessories", "home_kitchen_decor",
      "handicrafts_art", "beauty_personal_care", "food_grocery",
      "toys_children", "books_stationery"
    ]) {
      expect(migration).toContain(`'rinovyx-buyer-deposit-immediate-revenue-v1', '${category}', 700`);
    }
  });

  it("recognizes immediate deposit revenue and permits only seller-confirmed manual refunds", () => {
    const migration = readFileSync(
      new URL("../../migrations/150_rinovyx_immediate_deposit_recognition_and_return_refund.cjs", import.meta.url),
      "utf8"
    );
    expect(migration).toContain("'deposit_revenue_recognized'");
    expect(migration).toContain("'deposit_revenue_refund'");
    expect(migration).toContain("'seller_return_confirmed'");
    expect(migration).toContain("Only an active seller owner or admin may confirm a returned order");
    expect(migration).toContain("Platform deposit refund permission denied");
    expect(migration).toContain("manual-deposit-refund-done:");
    expect(migration).toContain("forward-only");
  });

  it("retires the old delivery-response and two-hour commission execution paths", () => {
    const migration = readFileSync(
      new URL("../../migrations/150_rinovyx_retire_legacy_delivery_settlement.cjs", import.meta.url),
      "utf8"
    );
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)");
    expect(migration).toContain("REVOKE EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)");
    expect(migration).toContain("RETURN false;");
    expect(migration).toContain("forward-only");
  });
});
