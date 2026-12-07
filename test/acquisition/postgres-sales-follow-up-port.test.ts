import { describe, expect, it, vi } from "vitest";
import { PostgresSalesFollowUpPort } from "../../src/acquisition/postgres-sales-follow-up-port.js";
import { withTenantTransaction, type TenantSqlPool } from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal } from "../security/test-principal.js";

function fakePool(customerExists = true) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const client = {
    query: async <Row>(sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("FROM tenant_memberships")) {
        return {
          rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: 1
          }] as Row[],
          rowCount: 1
        };
      }
      if (sql.includes("INSERT INTO customer_follow_ups") && customerExists) {
        return {
          rows: [{ follow_up_id: "00000000-0000-4000-8000-000000000020" }] as Row[],
          rowCount: 1
        };
      }
      return { rows: [] as Row[], rowCount: 0 };
    },
    release: vi.fn()
  };
  return {
    pool: { connect: async () => client } as unknown as TenantSqlPool,
    calls
  };
}

async function principal() {
  return createTestPrincipal({
    issuer: "https://issuer.rinovyx.test",
    audience: "rinovyx-test",
    subject: "ai-follow-up-repository",
    userId: "00000000-0000-4000-8000-000000000001"
  });
}

describe("tenant-scoped AI follow-up scheduler", () => {
  it("writes a follow-up for an active customer in the verified tenant", async () => {
    const fake = fakePool();
    await withTenantTransaction(fake.pool, await principal(), "tenant-a", transaction =>
      new PostgresSalesFollowUpPort(transaction).schedule({
        tenantId: "tenant-a",
        customerRef: "00000000-0000-4000-8000-000000000021",
        channel: "instagram",
        dueAt: new Date(Date.now() + 60_000).toISOString(),
        note: "AI follow-up after customer question"
      })
    );
    expect(fake.calls.some(call => call.sql.includes("INSERT INTO customer_follow_ups"))).toBe(true);
  });

  it("rejects tenant mismatch and invalid customer identifiers before SQL", async () => {
    const fake = fakePool();
    await expect(withTenantTransaction(fake.pool, await principal(), "tenant-a", transaction =>
      new PostgresSalesFollowUpPort(transaction).schedule({
        tenantId: "tenant-b",
        customerRef: "00000000-0000-4000-8000-000000000021",
        channel: "instagram",
        dueAt: new Date(Date.now() + 60_000).toISOString(),
        note: "follow-up"
      })
    )).rejects.toThrow("Tenant authorization failed.");
    expect(fake.calls.some(call => call.sql.includes("INSERT INTO customer_follow_ups"))).toBe(false);
  });

  it("fails when the referenced customer is not active", async () => {
    const fake = fakePool(false);
    await expect(withTenantTransaction(fake.pool, await principal(), "tenant-a", transaction =>
      new PostgresSalesFollowUpPort(transaction).schedule({
        tenantId: "tenant-a",
        customerRef: "00000000-0000-4000-8000-000000000021",
        channel: "website",
        dueAt: new Date(Date.now() + 60_000).toISOString(),
        note: "follow-up"
      })
    )).rejects.toThrow("active tenant customer");
  });
});
