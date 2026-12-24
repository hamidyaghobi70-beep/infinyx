import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import {
  assertRinovyxSchemaReady,
  RinovyxSchemaReadinessError
} from "../../src/persistence/rinovyx-schema-readiness.js";

function fakePool(missing: readonly string[] = []): Pick<Pool, "query"> {
  return {
    query: vi.fn(async (_sql: string, values?: unknown[]) => {
      const names = values?.[0] as string[];
      return {
        rows: [...names].sort().map(table_name => ({ table_name, present: !missing.includes(table_name) })),
        rowCount: names.length
      };
    })
  } as unknown as Pick<Pool, "query">;
}

describe("RINOVYX PostgreSQL schema readiness", () => {
  it("accepts a database with the full private-pilot schema inventory", async () => {
    await expect(assertRinovyxSchemaReady(fakePool())).resolves.toBeUndefined();
  });

  it("fails closed and identifies missing required tables before the listener starts", async () => {
    await expect(assertRinovyxSchemaReady(fakePool([
      "web_sessions",
      "platform_staff_role_assignments"
    ]))).rejects.toMatchObject({
      name: "RinovyxSchemaReadinessError",
      missingTables: ["platform_staff_role_assignments", "web_sessions"]
    });
  });

  it("uses a parameterized table inventory rather than interpolating identifiers", async () => {
    const pool = fakePool();
    await assertRinovyxSchemaReady(pool);
    const query = vi.mocked(pool.query);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain("to_regclass");
    const requiredTables = query.mock.calls[0]?.[1]?.[0] as string[];
    expect(requiredTables).toContain("orders");
    expect(requiredTables).toContain("rinovyx_growth_links");
    expect(requiredTables).toContain("rinovyx_growth_attribution_events");
    expect(requiredTables).toContain("platform_staff_accounts");
    expect(requiredTables).toContain("rinovyx_seller_identity_verifications");
    expect(requiredTables).not.toContain("rinovyx_merchant_service_suspensions");
    expect(requiredTables).not.toContain("rinovyx_commission_assessments");
    expect(requiredTables).not.toContain("rinovyx_daily_settlement_statements");
    expect(requiredTables).not.toContain("rinovyx_settlement_payment_submissions");
    expect(requiredTables).toContain("rinovyx_ai_provider_budget_policy");
    expect(requiredTables).toContain("rinovyx_ai_provider_usage_reservations");
    expect(requiredTables).toContain("rinovyx_ai_provider_usage_events");
    expect(requiredTables).toContain("rinovyx_ai_provider_cost_observations");
    expect(requiredTables).toContain("rinovyx_agentic_engine_operations");
    expect(requiredTables).toContain("rinovyx_agentic_engine_operation_events");
    expect(requiredTables).toContain("rinovyx_agentic_engine_quota_policies");
    expect(requiredTables).toContain("rinovyx_agentic_engine_quota_usage");
    expect(requiredTables).toContain("rinovyx_agentic_api_keys");
    expect(requiredTables).toContain("rinovyx_agentic_api_key_events");
    expect(requiredTables).not.toContain("session_refresh_reservations");
  });

  it("exposes a typed readiness error", () => {
    const error = new RinovyxSchemaReadinessError(["orders"]);
    expect(error).toBeInstanceOf(Error);
    expect(error.missingTables).toEqual(["orders"]);
    expect(error.message).toContain("orders");
  });
});
