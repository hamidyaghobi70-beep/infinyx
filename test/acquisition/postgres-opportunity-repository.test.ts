import { describe, expect, it, vi } from "vitest";
import { PostgresOpportunityRepository } from "../../src/acquisition/postgres-opportunity-repository.js";
import { withTenantTransaction, type TenantSqlPool } from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal } from "../security/test-principal.js";
import type { RankedProspect } from "../../src/acquisition/contracts.js";

function fakePool(insertRows = true) {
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
      if (sql.includes("INSERT INTO rinovyx_ai_opportunities") && insertRows) {
        return {
          rows: [{ opportunity_id: "00000000-0000-4000-8000-000000000020" }] as Row[],
          rowCount: 1
        };
      }
      return { rows: [] as Row[], rowCount: 0 };
    },
    release: vi.fn()
  };
  return {
    pool: { connect: async () => client } as unknown as TenantSqlPool,
    calls,
    client
  };
}

const prospect: RankedProspect = {
  sourceId: "public.shop",
  source: "instagram",
  profileUrl: "https://www.instagram.com/public.shop/",
  displayName: "Public Shop",
  score: 88,
  disposition: "qualified",
  reasonCodes: ["PRODUCT_RELEVANCE", "BUYING_INTENT_LANGUAGE"],
  observedAt: new Date().toISOString()
};

async function principal() {
  return createTestPrincipal({
    issuer: "https://issuer.rinovyx.test",
    audience: "rinovyx-test",
    subject: "ai-opportunity-repository",
    userId: "00000000-0000-4000-8000-000000000001"
  });
}

describe("tenant-scoped AI opportunity repository", () => {
  it("upserts qualified opportunities only within the verified tenant transaction", async () => {
    const fake = fakePool();
    const count = await withTenantTransaction(fake.pool, await principal(), "tenant-a", transaction =>
      new PostgresOpportunityRepository(transaction).upsertRankedProspects("tenant-a", [prospect])
    );
    expect(count).toBe(1);
    const insert = fake.calls.find(call => call.sql.includes("INSERT INTO rinovyx_ai_opportunities"));
    expect(insert?.values?.[1]).toBe("tenant-a");
    expect(fake.client.release).toHaveBeenCalledOnce();
  });

  it("rejects a tenant identifier that differs from the verified transaction context", async () => {
    const fake = fakePool();
    await expect(withTenantTransaction(fake.pool, await principal(), "tenant-a", transaction =>
      new PostgresOpportunityRepository(transaction).upsertRankedProspects("tenant-b", [prospect])
    )).rejects.toThrow("Tenant authorization failed.");
    expect(fake.calls.some(call => call.sql.includes("INSERT INTO rinovyx_ai_opportunities"))).toBe(false);
  });

  it("does not issue SQL for an empty batch", async () => {
    const fake = fakePool();
    const count = await withTenantTransaction(fake.pool, await principal(), "tenant-a", transaction =>
      new PostgresOpportunityRepository(transaction).upsertRankedProspects("tenant-a", [])
    );
    expect(count).toBe(0);
    expect(fake.calls.some(call => call.sql.includes("INSERT INTO rinovyx_ai_opportunities"))).toBe(false);
  });
});
