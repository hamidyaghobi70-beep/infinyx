import { describe, expect, it } from "vitest";
import { createRinovyxFollowUpCapability } from "../../src/core/rinovyx-follow-up-capability.js";
import { withTenantTransaction } from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";
const customerId = "00000000-0000-4000-8000-000000000021";
const followUpId = "00000000-0000-4000-8000-000000000031";

function createPool(options: { customerExists?: boolean; followUpExists?: boolean } = {}) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM customers c")) {\n        return { rows: [{ name: "Prospect", record_type: "lead", source: "instagram", created_at: "2026-12-17T09:00:00.000Z", open_follow_up_count: 2, last_completed_follow_up_at: "2026-12-16T09:00:00.000Z", has_order: true }], rowCount: 1 };\n      }\n      if (sql.includes("FROM customer_follow_ups") && sql.includes("ORDER BY")) {
        return { rows: [{ follow_up_id: followUpId, customer_id: customerId, title: "Call back", due_at: "2026-12-18T10:00:00.000Z", notes: null, status: "open", completed_at: null, created_at: "2026-12-17T10:00:00.000Z", updated_at: "2026-12-17T10:00:00.000Z" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO customer_follow_ups")) {
        return { rows: options.customerExists === false ? [] : [{ follow_up_id: followUpId }], rowCount: options.customerExists === false ? 0 : 1 };
      }
      if (sql.includes("UPDATE customer_follow_ups")) {
        return { rows: options.followUpExists === false ? [] : [{ follow_up_id: followUpId }], rowCount: options.followUpExists === false ? 0 : 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return { pool: { connect: async () => client }, calls };
}

async function principal() {
  return createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-follow-up-core-test",
    userId
  });
}

describe("RINOVYX follow-up Core capability", () => {
  it("reads only follow-ups scoped to the verified tenant and requested filters", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxFollowUpCapability();
    await capability.module.start?.();
    const rows = await withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.readFollowUps(transaction, actor, { status: "open", customerId })
    );
    expect(rows).toHaveLength(1);
    expect(calls.find(call => call.sql.includes("FROM customer_follow_ups") && call.sql.includes("ORDER BY"))?.values)
      .toEqual([tenantId, "open", customerId]);
    expect(calls.some(call => call.sql.includes("LIMIT 100"))).toBe(true);
    await capability.module.stop?.();
  });

  it("reads recovery context and related order/follow-up facts under tenant scope", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxFollowUpCapability();
    await capability.module.start?.();
    const context = await withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.readRecoveryContext(transaction, actor, customerId)
    );
    expect(context).toMatchObject({
      customerName: "Prospect", recordType: "lead", source: "instagram",
      openFollowUpCount: 2, lastCompletedFollowUpAt: "2026-12-16T09:00:00.000Z", hasOrder: true
    });
    expect(calls.find(call => call.sql.includes("FROM customers c"))?.values).toEqual([tenantId, customerId]);
    expect(calls.some(call => call.sql.includes("FROM orders o"))).toBe(true);
    expect(calls.some(call => call.sql.includes("FROM customer_follow_ups f"))).toBe(true);
    await capability.module.stop?.();
  });

  it("creates a follow-up only for an active customer in the verified tenant", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxFollowUpCapability();
    await capability.module.start?.();
    const result = await withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.createFollowUp(transaction, actor, {
        followUpId, customerId, title: "Call back", dueAt: "2026-12-18T10:00:00.000Z", notes: null
      })
    );
    expect(result).toBe("created");
    expect(calls.find(call => call.sql.includes("INSERT INTO customer_follow_ups"))?.values)
      .toEqual([followUpId, tenantId, customerId, "Call back", "2026-12-18T10:00:00.000Z", null]);
    expect(calls.some(call => call.sql.includes("archived_at IS NULL"))).toBe(true);
    await capability.module.stop?.();
  });

  it("returns not_found when the customer is absent or archived", async () => {
    const actor = await principal();
    const { pool, calls } = createPool({ customerExists: false });
    const capability = createRinovyxFollowUpCapability();
    await capability.module.start?.();
    const result = await withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.createFollowUp(transaction, actor, {
        followUpId, customerId, title: "Call back", dueAt: "2026-12-18T10:00:00.000Z", notes: null
      })
    );
    expect(result).toBe("not_found");
    expect(calls.some(call => call.sql.includes("INSERT INTO customer_follow_ups"))).toBe(true);
    await capability.module.stop?.();
  });

  it("updates status and derives completed_at atomically with tenant-scoped SQL", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxFollowUpCapability();
    await capability.module.start?.();
    const result = await withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.updateFollowUp(transaction, actor, followUpId, [{ column: "status", value: "completed" }])
    );
    expect(result).toBe("updated");
    const update = calls.find(call => call.sql.includes("UPDATE customer_follow_ups"));
    expect(update?.sql).toContain("status = $1");
    expect(update?.sql).toContain("completed_at = CASE WHEN $1::text = 'completed' THEN now() ELSE NULL END");
    expect(update?.sql).toContain("follow_up_id = $2::uuid AND tenant_id = $3");
    expect(update?.values).toEqual(["completed", followUpId, tenantId]);
    await capability.module.stop?.();
  });

  it("rejects unsafe update identifiers, duplicate fields and malformed IDs", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxFollowUpCapability();
    await capability.module.start?.();
    await expect(withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.updateFollowUp(transaction, actor, followUpId, [
        { column: "status; DELETE FROM customer_follow_ups; --" as never, value: "completed" }
      ])
    )).rejects.toThrow("Follow-up update fields are invalid.");
    await expect(withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.updateFollowUp(transaction, actor, followUpId, [
        { column: "status", value: "open" }, { column: "status", value: "completed" }
      ])
    )).rejects.toThrow("Follow-up update fields are invalid.");
    await expect(withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.updateFollowUp(transaction, actor, "not-a-uuid", [{ column: "status", value: "open" }])
    )).rejects.toThrow("Follow-up update fields are invalid.");
    expect(calls.some(call => call.sql.includes("UPDATE customer_follow_ups"))).toBe(false);
    await capability.module.stop?.();
  });

  it("fails closed when the lifecycle module is stopped or tenant context is absent", async () => {
    const actor = await principal();
    const capability = createRinovyxFollowUpCapability();
    await expect(capability.port.readFollowUps({ query: async () => [] } as never, actor, { status: null, customerId: null }))
      .rejects.toThrow("RINOVYX follow-up capability is not running.");
    await capability.module.start?.();
    await expect(capability.port.readFollowUps({ query: async () => [] } as never, actor, { status: null, customerId: null }))
      .rejects.toThrow("Tenant authorization failed.");
    await capability.module.stop?.();
  });
});
