import { describe, expect, it } from "vitest";
import { createRinovyxCustomerReadCapability } from "../../src/core/rinovyx-customer-read-capability.js";
import { withTenantTransaction } from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";

function createPool() {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const customer = {
    customer_id: "00000000-0000-4000-8000-000000000091",
    record_type: "customer",
    name: "Manual Customer",
    email: "manual@example.com",
    phone: "+44123456789",
    source: "manual",
    acquisition_class: "seller_owned_channel",
    acquisition_channel: "seller_crm",
    acquisition_actor: userId,
    acquisition_recorded_at: new Date("2026-12-12T10:00:00.000Z"),
    notes: "Seller-entered note",
    archived_at: null,
    created_at: new Date("2026-12-12T09:00:00.000Z"),
    updated_at: new Date("2026-12-12T10:00:00.000Z")
  };
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM customers")) return { rows: [customer], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return { pool: { connect: async () => client }, calls };
}

describe("RINOVYX customer read capability", () => {
  it("reads only the authorized tenant and applies archived/type filters in Core", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-customer-read-test",
      userId
    });
    const { pool, calls } = createPool();
    const capability = createRinovyxCustomerReadCapability();
    await capability.module.start?.();

    const records = await withTenantTransaction(pool as never, principal, tenantId, transaction =>
      capability.port.readCustomers(transaction, principal, { includeArchived: true, recordType: "customer" })
    );

    expect(records).toHaveLength(1);
    expect(records[0]?.name).toBe("Manual Customer");
    const query = calls.find(call => call.sql.includes("FROM customers"));
    expect(query?.sql).toContain("tenant_id = $1");
    expect(query?.sql).toContain("($2::boolean OR archived_at IS NULL)");
    expect(query?.sql).toContain("($3::text IS NULL OR record_type = $3)");
    expect(query?.sql).toContain("ORDER BY created_at DESC, customer_id DESC");
    expect(query?.sql).toContain("LIMIT 100");
    expect(query?.values).toEqual([tenantId, true, "customer"]);

    await capability.module.stop?.();
  });

  it("rejects calls without a trusted tenant transaction", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-customer-read-untrusted-test",
      userId
    });
    const capability = createRinovyxCustomerReadCapability();
    await capability.module.start?.();
    await expect(capability.port.readCustomers(
      { query: async () => [] } as never,
      principal,
      { includeArchived: false, recordType: null }
    )).rejects.toThrow("Tenant authorization failed.");
    await capability.module.stop?.();
  });

  it("rejects use while its Core lifecycle module is stopped", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-customer-read-stopped-test",
      userId
    });
    const capability = createRinovyxCustomerReadCapability();
    await expect(capability.port.readCustomers(
      { query: async () => [] } as never,
      principal,
      { includeArchived: false, recordType: null }
    )).rejects.toThrow("RINOVYX customer-read capability is not running.");
  });
});
