import { describe, expect, it } from "vitest";
import { createRinovyxCustomerCreateCapability } from "../../src/core/rinovyx-customer-create-capability.js";
import { withTenantTransaction } from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";
const customerId = "00000000-0000-4000-8000-000000000091";
const campaignId = "00000000-0000-4000-8000-000000000030";

function createPool(options: { attributable?: boolean; suspended?: boolean } = {}) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_merchant_service_suspensions")) {
        return { rows: options.suspended ? [{ suspension_id: "00000000-0000-4000-8000-000000000040" }] : [], rowCount: options.suspended ? 1 : 0 };
      }
      if (sql.includes("FROM marketing_campaigns")) {
        return { rows: options.attributable === false ? [] : [{ campaign_id: campaignId }], rowCount: options.attributable === false ? 0 : 1 };
      }
      if (sql.includes("INSERT INTO customers")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return { pool: { connect: async () => client }, calls };
}

describe("RINOVYX customer create capability", () => {
  it("validates an active campaign and inserts a tenant-bound CRM record", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-customer-create-test",
      userId
    });
    const { pool, calls } = createPool();
    const capability = createRinovyxCustomerCreateCapability();
    await capability.module.start?.();

    const result = await withTenantTransaction(pool as never, principal, tenantId, transaction =>
      capability.port.createCustomer(transaction, principal, {
        customerId, recordType: "lead", name: "Sample prospect",
        email: "prospect@example.test", phone: "+441234567890",
        source: "instagram", notes: "Asked for details", sourceCode: "ABC12345"
      })
    );

    expect(result).toBe("created");
    expect(calls.find(call => call.sql.includes("FROM marketing_campaigns"))?.values)
      .toEqual([tenantId, "ABC12345", "active"]);
    const insert = calls.find(call => call.sql.includes("INSERT INTO customers"));
    expect(insert?.values).toEqual([
      customerId, tenantId, "lead", "Sample prospect", "prospect@example.test",
      "+441234567890", "instagram", "Asked for details", campaignId
    ]);
    await capability.module.stop?.();
  });

  it("rejects unknown campaigns without inserting a customer", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-customer-create-unknown-campaign-test",
      userId
    });
    const { pool, calls } = createPool({ attributable: false });
    const capability = createRinovyxCustomerCreateCapability();
    await capability.module.start?.();
    const result = await withTenantTransaction(pool as never, principal, tenantId, transaction =>
      capability.port.createCustomer(transaction, principal, {
        customerId, recordType: "lead", name: "Sample prospect",
        email: null, phone: null, source: "unknown", notes: null, sourceCode: "UNKNOWN1"
      })
    );
    expect(result).toBe("campaign_not_attributable");
    expect(calls.some(call => call.sql.includes("INSERT INTO customers"))).toBe(false);
    await capability.module.stop?.();
  });

  it("blocks campaign-attributed acquisition during merchant suspension", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-customer-create-suspended-test",
      userId
    });
    const { pool, calls } = createPool({ suspended: true });
    const capability = createRinovyxCustomerCreateCapability();
    await capability.module.start?.();
    const result = await withTenantTransaction(pool as never, principal, tenantId, transaction =>
      capability.port.createCustomer(transaction, principal, {
        customerId, recordType: "lead", name: "Sample prospect",
        email: null, phone: null, source: "instagram", notes: null, sourceCode: "ABC12345"
      })
    );
    expect(result).toBe("merchant_suspended");
    expect(calls.some(call => call.sql.includes("FROM marketing_campaigns"))).toBe(false);
    expect(calls.some(call => call.sql.includes("INSERT INTO customers"))).toBe(false);
    await capability.module.stop?.();
  });

  it("does not run campaign-specific suspension checks for manual CRM creation", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-customer-create-manual-suspended-test",
      userId
    });
    const { pool, calls } = createPool({ suspended: true });
    const capability = createRinovyxCustomerCreateCapability();
    await capability.module.start?.();
    const result = await withTenantTransaction(pool as never, principal, tenantId, transaction =>
      capability.port.createCustomer(transaction, principal, {
        customerId, recordType: "customer", name: "Manual record",
        email: null, phone: null, source: "manual", notes: null, sourceCode: null
      })
    );
    expect(result).toBe("created");
    expect(calls.some(call => call.sql.includes("pg_advisory_xact_lock"))).toBe(false);
    expect(calls.some(call => call.sql.includes("FROM marketing_campaigns"))).toBe(false);
    expect(calls.some(call => call.sql.includes("INSERT INTO customers"))).toBe(true);
    await capability.module.stop?.();
  });

  it("rejects calls without a trusted tenant transaction", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-customer-create-untrusted-test",
      userId
    });
    const capability = createRinovyxCustomerCreateCapability();
    await capability.module.start?.();
    await expect(capability.port.createCustomer(
      { query: async () => [] } as never,
      principal,
      {
        customerId, recordType: "lead", name: "Sample prospect",
        email: null, phone: null, source: "manual", notes: null, sourceCode: null
      }
    )).rejects.toThrow("Tenant authorization failed.");
    await capability.module.stop?.();
  });
});
