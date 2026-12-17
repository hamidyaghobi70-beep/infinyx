import { describe, expect, it } from "vitest";
import { createRinovyxCustomerWriteCapability } from "../../src/core/rinovyx-customer-write-capability.js";
import { withTenantTransaction } from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";
const customerId = "00000000-0000-4000-8000-000000000091";

function createPool(options: { suspended?: boolean; campaignFound?: boolean; source?: string } = {}) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_merchant_service_suspensions")) {
        return { rows: options.suspended ? [{ suspension_id: "suspension-1" }] : [], rowCount: options.suspended ? 1 : 0 };
      }
      if (sql.includes("FROM marketing_campaigns")) {
        return { rows: options.campaignFound === false ? [] : [{ campaign_id: "00000000-0000-4000-8000-000000000030" }], rowCount: options.campaignFound === false ? 0 : 1 };
      }
      if (sql.includes("SELECT source FROM customers")) {
        return { rows: options.source === "missing" ? [] : [{ source: options.source ?? "manual" }], rowCount: options.source === "missing" ? 0 : 1 };
      }
      if (sql.includes("UPDATE customers")) {
        return { rows: options.source === "missing" ? [] : [{ customer_id: customerId, record_type: "customer" }], rowCount: options.source === "missing" ? 0 : 1 };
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
    subject: "rinovyx-customer-write-test",
    userId
  });
}

describe("RINOVYX customer write capability", () => {
  it("creates tenant-bound customer records and validates campaign attribution under suspension lock", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxCustomerWriteCapability();
    await capability.module.start?.();
    const result = await withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.createCustomer(transaction, actor, {
        customerId, recordType: "lead", name: "Lead", email: null, phone: null,
        source: "instagram", notes: null, sourceCode: "ABC12345"
      })
    );
    expect(result).toBe("created");
    expect(calls.some(call => call.sql.includes("pg_advisory_xact_lock"))).toBe(true);
    expect(calls.find(call => call.sql.includes("FROM marketing_campaigns"))?.values)
      .toEqual([tenantId, "ABC12345", "active"]);
    expect(calls.find(call => call.sql.includes("INSERT INTO customers"))?.values)
      .toEqual([customerId, tenantId, "lead", "Lead", null, null, "instagram", null, "00000000-0000-4000-8000-000000000030"]);
    await capability.module.stop?.();
  });

  it("does not create attributed leads for suspended or unattributable campaigns", async () => {
    const actor = await principal();
    const capability = createRinovyxCustomerWriteCapability();
    await capability.module.start?.();
    for (const [options, expected] of [
      [{ suspended: true }, "merchant_suspended"],
      [{ campaignFound: false }, "campaign_not_attributable"]
    ] as const) {
      const { pool, calls } = createPool(options);
      const result = await withTenantTransaction(pool as never, actor, tenantId, transaction =>
        capability.port.createCustomer(transaction, actor, {
          customerId, recordType: "lead", name: "Lead", email: null, phone: null,
          source: "referral", notes: null, sourceCode: "ABC12345"
        })
      );
      expect(result).toBe(expected);
      expect(calls.some(call => call.sql.includes("INSERT INTO customers"))).toBe(false);
    }
    await capability.module.stop?.();
  });

  it("updates, converts and archives only records in the authorized tenant", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxCustomerWriteCapability();
    await capability.module.start?.();
    await withTenantTransaction(pool as never, actor, tenantId, async transaction => {
      expect(await capability.port.updateCustomer(transaction, actor, customerId, [
        { column: "name", value: "Updated" }, { column: "notes", value: "Follow up" }
      ])).toBe("updated");
      expect(await capability.port.convertLead(transaction, actor, customerId)).toBe("updated");
      expect(await capability.port.setCustomerArchived(transaction, actor, customerId, true)).toBe("updated");
    });
    const update = calls.find(call => call.sql.includes("UPDATE customers SET name"));
    expect(update?.sql).toContain("customer_id = $3::uuid AND tenant_id = $4");
    expect(update?.values).toEqual(["Updated", "Follow up", customerId, tenantId]);
    expect(calls.some(call => call.sql.includes("record_type = 'lead'") && call.sql.includes("archived_at IS NULL"))).toBe(true);
    expect(calls.some(call => call.sql.includes("COALESCE(archived_at, now())"))).toBe(true);
    await capability.module.stop?.();
  });

  it("rejects untrusted update column names before composing SQL", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxCustomerWriteCapability();
    await capability.module.start?.();
    await expect(withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.updateCustomer(transaction, actor, customerId, [
        { column: "name; DELETE FROM customers; --" as never, value: "Injected" }
      ])
    )).rejects.toThrow("Customer update fields are invalid.");
    expect(calls.some(call => call.sql.includes("SELECT source FROM customers"))).toBe(false);
    await capability.module.stop?.();
  });

  it("rejects duplicate update columns and malformed customer identifiers", async () => {
    const actor = await principal();
    const { pool, calls } = createPool();
    const capability = createRinovyxCustomerWriteCapability();
    await capability.module.start?.();
    await expect(withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.updateCustomer(transaction, actor, customerId, [
        { column: "name", value: "First" },
        { column: "name", value: "Second" }
      ])
    )).rejects.toThrow("Customer update fields are invalid.");
    await expect(withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.convertLead(transaction, actor, "not-a-uuid")
    )).rejects.toThrow("Customer ID is invalid.");
    expect(calls.some(call => call.sql.includes("SELECT source FROM customers"))).toBe(false);
    await capability.module.stop?.();
  });

  it("protects platform-managed storefront buyer contact data", async () => {
    const actor = await principal();
    const { pool, calls } = createPool({ source: "website" });
    const capability = createRinovyxCustomerWriteCapability();
    await capability.module.start?.();
    const result = await withTenantTransaction(pool as never, actor, tenantId, transaction =>
      capability.port.updateCustomer(transaction, actor, customerId, [{ column: "email", value: "forged@example.com" }])
    );
    expect(result).toBe("website_buyer_data_managed_by_platform");
    expect(calls.some(call => call.sql.startsWith("UPDATE customers SET email"))).toBe(false);
    await capability.module.stop?.();
  });

  it("fails closed when its lifecycle module is stopped or transaction context is absent", async () => {
    const actor = await principal();
    const capability = createRinovyxCustomerWriteCapability();
    await expect(capability.port.convertLead({ query: async () => [] } as never, actor, customerId))
      .rejects.toThrow("RINOVYX customer-write capability is not running.");
    await capability.module.start?.();
    await expect(capability.port.convertLead({ query: async () => [] } as never, actor, customerId))
      .rejects.toThrow("Tenant authorization failed.");
    await capability.module.stop?.();
  });
});
