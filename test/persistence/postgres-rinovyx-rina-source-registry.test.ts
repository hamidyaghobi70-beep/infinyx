import { describe, expect, it, vi } from "vitest";
import type { PostgresClientLike, PostgresPoolLike } from "../../src/persistence/postgres-pool-adapter.js";
import {
  createPostgresRinovyxRinaSourceRegistry,
  RinovyxRinaWorkerIdentityError
} from "../../src/persistence/postgres-rinovyx-rina-source-registry.js";

class FakeClient implements PostgresClientLike {
  readonly calls: Array<{ sql: string; values?: unknown[] }> = [];
  releasedWith: Error | undefined;
  constructor(
    private readonly role = "rinovyx_rina_worker",
    private readonly rowsByQuery: Record<string, unknown[]> = {}
  ) {}
  async query<Row = Record<string, unknown>>(
    sql: string,
    values?: unknown[]
  ): Promise<{ rows: Row[]; rowCount: number }> {
    this.calls.push({ sql, values });
    if (sql === "SELECT current_user AS role_name") {
      return { rows: [{ role_name: this.role } as Row], rowCount: 1 };
    }
    const key = sql.includes("reserve_rinovyx_rina_prospect_source_usage_with_retry")
      ? "reserve"
      : sql.includes("record_rinovyx_rina_prospect_source_result_with_retry")
        ? "record"
        : sql.includes("FROM public.rinovyx_rina_prospect_sources")
          ? "sources" : "";
    return { rows: (this.rowsByQuery[key] ?? []) as Row[], rowCount: this.rowsByQuery[key]?.length ?? 0 };
  }
  release(error?: Error): void {
    this.releasedWith = error;
  }
}

function makeRegistry(client: FakeClient) {
  const pool: PostgresPoolLike = { connect: vi.fn(async () => client) };
  return createPostgresRinovyxRinaSourceRegistry({
    pool,
    expectedDatabaseRole: "rinovyx_rina_worker"
  });
}

describe("PostgreSQL Rina source registry worker adapter", () => {
  it("verifies the dedicated database role before running worker queries", async () => {
    const client = new FakeClient("infinyx_app");
    const registry = makeRegistry(client);
    await expect(registry.listEligibleSources()).rejects.toBeInstanceOf(RinovyxRinaWorkerIdentityError);
    expect(client.calls.map(call => call.sql)).toContain("SELECT current_user AS role_name");
    expect(client.calls.some(call => call.sql.includes("FROM public.rinovyx_rina_prospect_sources"))).toBe(false);
    expect(client.releasedWith).toBeInstanceOf(Error);
  });

  it("loads only healthy enabled sources and validates their bounded registry contract", async () => {
    const client = new FakeClient("rinovyx_rina_worker", {
      sources: [{
        source_key: "instagram",
        allowed_modes: ["related_pages", "buyer_intent"],
        approval_reference: "approved-meta-business-use",
        approval_expires_at: null,
        secret_reference_name: "RINOVYX_RINA_SECRET_META_ACCESS_TOKEN",
        max_results_per_request: 15,
        global_daily_request_limit: 1000,
        tenant_daily_request_limit: 50,
        config_revision: 2
      }, {
        source_key: "facebook",
        allowed_modes: ["buyer_intent"],
        approval_reference: "approved-but-bad-secret-reference",
        approval_expires_at: null,
        secret_reference_name: "DATABASE_URL",
        max_results_per_request: 10,
        global_daily_request_limit: 100,
        tenant_daily_request_limit: 10,
        config_revision: 1
      }, {
        source_key: "unknown-provider",
        allowed_modes: ["buyer_intent"],
        approval_reference: "invalid",
        approval_expires_at: null,
        secret_reference_name: null,
        max_results_per_request: 10,
        global_daily_request_limit: 100,
        tenant_daily_request_limit: 10,
        config_revision: 1
      }]
    });
    const rows = await makeRegistry(client).listEligibleSources();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: "instagram",
      supportedModes: ["related_pages", "buyer_intent"],
      secretReferenceName: "RINOVYX_RINA_SECRET_META_ACCESS_TOKEN",
      maxResults: 15,
      healthState: "healthy"
    });
    expect(client.calls.some(call => call.sql.includes("health_state = 'healthy'"))).toBe(true);
    expect(client.releasedWith).toBeUndefined();
  });

  it("reserves usage only through the quota function", async () => {
    const client = new FakeClient("rinovyx_rina_worker", { reserve: [{ reserved: true }] });
    const reserved = await makeRegistry(client).reserveUsage({
      source: "instagram",
      tenantId: "tenant-1",
      subjectId: "11111111-1111-4111-8111-111111111111",
      mode: "buyer_intent",
      requestId: "b5e1e3d2-8a3d-4c12-9a9d-9b0f3f4a1a21"
    });
    expect(reserved).toBe(true);
    expect(client.calls.some(call => call.sql.includes("reserve_rinovyx_rina_prospect_source_usage_with_retry"))).toBe(true);
    expect(client.calls.some(call => call.sql.startsWith("INSERT INTO"))).toBe(false);
  });

  it("rejects malformed requests before acquiring a worker connection", async () => {
    const client = new FakeClient();
    const registry = makeRegistry(client);
    await expect(registry.reserveUsage({
      source: "instagram",
      tenantId: "tenant-1",
      subjectId: "11111111-1111-4111-8111-111111111111",
      mode: "buyer_intent",
      requestId: "not-a-uuid"
    })).rejects.toThrow(TypeError);
    expect(client.calls).toHaveLength(0);
  });

  it("rejects an invalid seller scope before acquiring a worker connection", async () => {
    const client = new FakeClient();
    const registry = makeRegistry(client);
    await expect(registry.reserveUsage({
      source: "instagram",
      tenantId: "tenant-1",
      subjectId: "not-a-uuid",
      mode: "buyer_intent",
      requestId: "b5e1e3d2-8a3d-4c12-9a9d-9b0f3f4a1a21"
    })).rejects.toThrow(TypeError);
    expect(client.calls).toHaveLength(0);
  });

  it("records bounded success and failure outcomes through the database function", async () => {
    const client = new FakeClient();
    const registry = makeRegistry(client);
    await registry.recordOutcome({
      source: "web",
      tenantId: "tenant-1",
      subjectId: "11111111-1111-4111-8111-111111111111",
      mode: "related_pages",
      requestId: "b5e1e3d2-8a3d-4c12-9a9d-9b0f3f4a1a21",
      outcome: "succeeded",
      resultCount: 3
    });
    expect(client.calls.some(call => call.sql.includes("record_rinovyx_rina_prospect_source_result_with_retry"))).toBe(true);
    await expect(registry.recordOutcome({
      source: "web",
      tenantId: "tenant-1",
      subjectId: "11111111-1111-4111-8111-111111111111",
      mode: "related_pages",
      requestId: "b5e1e3d2-8a3d-4c12-9a9d-9b0f3f4a1a21",
      outcome: "failed",
      resultCount: 2
    })).rejects.toThrow(TypeError);
  });
});
