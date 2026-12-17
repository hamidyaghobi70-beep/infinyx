import { describe, expect, it } from "vitest";
import { createRinovyxDashboardReadCapability } from "../../src/core/rinovyx-dashboard-read-capability.js";
import { withTenantTransaction } from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";

function createPool() {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("SELECT timezone, currency_code")) {
        return { rows: [{ timezone: "Asia/Tehran", currency_code: "IRR", currency_minor_unit_exponent: 0 }], rowCount: 1 };
      }
      if (sql.includes("AS active_leads")) {
        return { rows: [{ active_leads: 3, active_customers: 7, new_records_30d: 4 }], rowCount: 1 };
      }
      if (sql.includes("AS active_products")) return { rows: [{ active_products: 12 }], rowCount: 1 };
      if (sql.includes("AS draft_orders")) return { rows: [{ draft_orders: 2, confirmed_orders: 3, fulfilled_orders: 4, cancelled_orders: 1 }], rowCount: 1 };
      if (sql.includes("sum(total_minor_units::numeric)")) return { rows: [{ currency_code: "IRR", currency_minor_unit_exponent: 0, order_count: 7, total_minor_units: "123456" }], rowCount: 1 };
      if (sql.includes("AS open_follow_ups")) return { rows: [{ open_follow_ups: 5, overdue_follow_ups: 2, due_next_7_days: 3 }], rowCount: 1 };
      if (sql.includes("AS order_id")) return { rows: [{ order_id: "00000000-0000-4000-8000-000000000030", status: "confirmed", currency_code: "IRR", currency_minor_unit_exponent: 0, total_minor_units: "1000", created_at: "2026-12-16T10:00:00.000Z" }], rowCount: 1 };
      if (sql.includes("AS customer_name")) return { rows: [{ follow_up_id: "00000000-0000-4000-8000-000000000031", customer_id: "00000000-0000-4000-8000-000000000032", customer_name: "Test buyer", title: "Call buyer", due_at: "2026-12-17T10:00:00.000Z" }], rowCount: 1 };
      if (sql.includes("AS leads_created_last_30_days")) return { rows: [{ leads_created_last_30_days: 3, converted_from_last_30_days: 1 }], rowCount: 1 };
      if (sql.includes("AS campaign_id")) return { rows: [{ campaign_id: "00000000-0000-4000-8000-000000000040", name: "Launch", channel: "instagram", lead_count: 3, converted_count: 1, conversion_rate_percent: "33.3" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return { pool: { connect: async () => client }, calls };
}

async function principal() {
  return createTestPrincipal({
    issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
    subject: "rinovyx-dashboard-read-core-test", userId
  });
}

describe("RINOVYX dashboard read Core capability", () => {
  it("returns a tenant-scoped operational snapshot through the verified transaction", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxDashboardReadCapability();
    await capability.module.start?.();

    const snapshot = await withTenantTransaction(pool as never, actor, tenantId, tx =>
      capability.port.readSnapshot(tx, actor)
    );

    expect(snapshot.store).toMatchObject({ timezone: "Asia/Tehran", currency_code: "IRR" });
    expect(snapshot.customers).toEqual({ active_leads: 3, active_customers: 7, new_records_30d: 4 });
    expect(snapshot.products.active_products).toBe(12);
    expect(snapshot.orders.confirmed_orders).toBe(3);
    expect(snapshot.currencyTotals[0]).toMatchObject({ currency_code: "IRR", total_minor_units: "123456" });
    expect(snapshot.followUps.open_follow_ups).toBe(5);
    expect(snapshot.recentOrders[0]?.status).toBe("confirmed");
    expect(snapshot.dueFollowUps[0]?.customer_name).toBe("Test buyer");
    expect(snapshot.leadCohort.converted_from_last_30_days).toBe(1);
    expect(snapshot.campaignFunnel[0]?.conversion_rate_percent).toBe("33.3");
    const reads = calls.filter(call => call.sql.trimStart().startsWith("SELECT") && !call.sql.includes("set_config") && !call.sql.includes("infinyx_get_current_tenant_membership"));
    expect(reads).toHaveLength(10);
    expect(reads.every(call => call.values?.[0] === tenantId)).toBe(true);
    await capability.module.stop?.();
  });

  it("fails closed when the capability is stopped or the tenant transaction is not verified", async () => {
    const actor = await principal();
    const capability = createRinovyxDashboardReadCapability();
    await expect(capability.port.readSnapshot({ query: async () => [] } as never, actor))
      .rejects.toThrow("RINOVYX dashboard read capability is not running.");
    await capability.module.start?.();
    await expect(capability.port.readSnapshot({ query: async () => [] } as never, actor))
      .rejects.toThrow("Tenant authorization failed.");
    await capability.module.stop?.();
  });
});
