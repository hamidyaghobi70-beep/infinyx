import { describe, expect, it, vi } from "vitest";
import type { PostgresClientLike, PostgresPoolLike } from "../../src/persistence/postgres-pool-adapter.js";
import { createPostgresRinovyxRinaWorkerPersistence } from "../../src/persistence/postgres-rinovyx-rina-worker-persistence.js";
import type { RinovyxRinaLeadSignal } from "../../src/core/rinovyx-rina-lead-scoring.js";

class FakeClient implements PostgresClientLike {
  readonly calls: Array<{ sql: string; values?: unknown[] }> = [];
  releasedWith: Error | undefined;
  constructor(private readonly role = "rinovyx_rina_worker") {}
  async query<Row = Record<string, unknown>>(sql: string, values?: unknown[]) {
    this.calls.push({ sql, values });
    if (sql === "SELECT current_user AS role_name") {
      return { rows: [{ role_name: this.role } as Row], rowCount: 1 };
    }
    if (sql.includes("rinovyx_rina_worker_list_targets")) {
      return { rows: [{
        tenant_id: "tenant-a",
        user_id: "11111111-1111-4111-8111-111111111111",
        discovery_query: "فروشگاه کیف چرمی",
        category_code: "apparel_bags_shoes",
        discovery_modes: ["related_pages", "buyer_intent"]
      } as Row], rowCount: 1 };
    }
    if (sql.includes("rinovyx_rina_worker_ingest_prospects")) {
      return { rows: [{ inserted: 1, refreshed: 0 } as Row], rowCount: 1 };
    }
    return { rows: [] as Row[], rowCount: 0 };
  }
  release(error?: Error) { this.releasedWith = error; }
}

function create(client: FakeClient) {
  const pool: PostgresPoolLike = { connect: vi.fn(async () => client) };
  return createPostgresRinovyxRinaWorkerPersistence({ pool, expectedDatabaseRole: "rinovyx_rina_worker" });
}

const signal: RinovyxRinaLeadSignal = {
  source: "web",
  publicUrl: "https://example.test/public/buyer-request",
  observedAt: new Date().toISOString(),
  intent: "looking_to_buy",
  categoryMatch: "exact",
  sellerCanFulfil: true,
  sourceAllowsBusinessUse: true,
  explicitBusinessContactInvitation: true
};

describe("Rina worker persistence boundary", () => {
  it("verifies the dedicated login before target enumeration", async () => {
    const client = new FakeClient("infinyx_app");
    await expect(create(client).listEligibleSellers(10)).rejects.toThrow(/identity/u);
    expect(client.calls.some(call => call.sql.includes("worker_list_targets"))).toBe(false);
    expect(client.releasedWith).toBeInstanceOf(Error);
  });

  it("returns only validated bounded seller target records from the worker function", async () => {
    const client = new FakeClient();
    const targets = await create(client).listEligibleSellers(10);
    expect(targets).toEqual([{
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111",
      query: "فروشگاه کیف چرمی",
      category: "apparel_bags_shoes",
      discoveryModes: ["related_pages", "buyer_intent"]
    }]);
    expect(client.calls.some(call => call.sql.includes("worker_list_targets"))).toBe(true);
  });

  it("rejects malformed target limits before connecting", async () => {
    const client = new FakeClient();
    await expect(create(client).listEligibleSellers(101)).rejects.toThrow(TypeError);
    expect(client.calls).toHaveLength(0);
  });

  it("keeps queue ingestion tenant/user bound and passes only qualified evidence", async () => {
    const client = new FakeClient();
    const persistence = create(client);
    const scope = { tenantId: "tenant-a", subjectId: "11111111-1111-4111-8111-111111111111" };
    const result = await persistence.queueForSeller(scope).ingest(scope, [signal]);
    expect(result).toEqual({ inserted: 1, refreshed: 0 });
    const call = client.calls.find(item => item.sql.includes("worker_ingest_prospects"));
    expect(call?.values?.[0]).toBe(scope.tenantId);
    expect(call?.values?.[1]).toBe(scope.subjectId);
    const payload = JSON.parse(String(call?.values?.[2]));
    expect(payload).toHaveLength(1);
    expect(payload[0]).toMatchObject({ source: "web", intent: "looking_to_buy", priority: "high" });
    expect(payload[0]).not.toHaveProperty("sourceAllowsBusinessUse");
  });

  it("rejects a mismatched seller scope before connecting", async () => {
    const client = new FakeClient();
    const persistence = create(client);
    const queue = persistence.queueForSeller({
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111"
    });
    await expect(queue.ingest({
      tenantId: "tenant-b",
      subjectId: "11111111-1111-4111-8111-111111111111"
    }, [signal])).rejects.toThrow(/scope/u);
    expect(client.calls).toHaveLength(0);
  });

  it("does not persist signals that fail the business-use approval check", async () => {
    const client = new FakeClient();
    const persistence = create(client);
    const scope = { tenantId: "tenant-a", subjectId: "11111111-1111-4111-8111-111111111111" };
    const denied = { ...signal, sourceAllowsBusinessUse: false };
    const result = await persistence.queueForSeller(scope).ingest(scope, [denied]);
    expect(result).toEqual({ inserted: 0, refreshed: 0 });
    expect(client.calls).toHaveLength(0);
  });
});
