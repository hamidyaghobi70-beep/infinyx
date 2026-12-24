import { describe, expect, it, vi } from "vitest";
import { createRinovyxRinaProspectWorkerModule } from "../../src/core/rinovyx-rina-prospect-worker.js";
import type { RinovyxRinaLeadSignal } from "../../src/core/rinovyx-rina-lead-scoring.js";

const sellers = [
  { tenantId: "tenant-a", subjectId: "11111111-1111-4111-8111-111111111111", query: "کیف چرمی", category: "apparel_bags_shoes", discoveryModes: ["related_pages", "buyer_intent"] },
  { tenantId: "tenant-b", subjectId: "22222222-2222-4222-8222-222222222222", query: "کفش", category: "apparel_bags_shoes", discoveryModes: ["buyer_intent"] }
];

const signal: RinovyxRinaLeadSignal = {
  source: "web",
  publicUrl: "https://example.org/public/buying-request",
  observedAt: new Date().toISOString(),
  categoryMatch: "exact",
  intent: "looking_to_buy",
  sellerCanFulfil: true,
  sourceAllowsBusinessUse: true,
  explicitBusinessContactInvitation: true
};

function logger() {
  return { info: vi.fn(), error: vi.fn() };
}

describe("Rina prospect worker module", () => {
  it("isolates each seller queue scope and persists only approved-source candidates", async () => {
    const scopes: Array<{ tenantId: string; subjectId: string }> = [];
    const ingested: Array<{ scope: { tenantId: string; subjectId: string }; signals: readonly RinovyxRinaLeadSignal[] }> = [];
    const log = logger();
    const module = createRinovyxRinaProspectWorkerModule({
      listEligibleSellers: async limit => sellers.slice(0, limit),
      getApprovedAdapters: async scope => [{
        source: "web",
        enabled: true,
        authorization: { businessUseApproved: true, approvalReference: "provider-approval-2026-001" },
        supportedModes: ["related_pages", "buyer_intent"],
        maxResults: 5,
        discover: async () => [signal]
      }],
      queueForSeller: scope => {
        scopes.push(scope);
        return {
          ingest: async (actualScope, signals) => {
            ingested.push({ scope: actualScope, signals });
            return { inserted: signals.length, refreshed: 0 };
          }
        };
      }
    }, log, { intervalMs: 60_000, batchSize: 10, concurrency: 2 });

    await module.initialize?.({} as never);
    await module.start?.({} as never);
    await module.stop?.({} as never);

    expect(scopes).toHaveLength(2);
    expect(new Set(scopes.map(scope => scope.tenantId))).toEqual(new Set(["tenant-a", "tenant-b"]));
    expect(ingested).toHaveLength(2);
    expect(ingested.map(item => item.scope.tenantId).sort()).toEqual(["tenant-a", "tenant-b"]);
    expect(ingested.every(item => item.signals.length === 1)).toBe(true);
    expect(log.error).not.toHaveBeenCalled();
  });

  it("executes only the discovery modes explicitly enabled by each seller", async () => {
    const requestedModes: string[] = [];
    const module = createRinovyxRinaProspectWorkerModule({
      listEligibleSellers: async () => [sellers[1]!],
      getApprovedAdapters: async () => [{
        source: "web",
        enabled: true,
        authorization: { businessUseApproved: true, approvalReference: "provider-approval-2026-001" },
        supportedModes: ["related_pages", "buyer_intent"],
        maxResults: 5,
        discover: async request => {
          requestedModes.push(request.mode);
          return [signal];
        }
      }],
      queueForSeller: () => ({
        ingest: async (_scope, signals) => ({ inserted: signals.length, refreshed: 0 })
      })
    }, logger(), { intervalMs: 60_000 });

    await module.start?.({} as never);
    await module.stop?.({} as never);

    expect(requestedModes).toEqual(["buyer_intent"]);
  });

  it("does not invent leads or persist when there are no approved connectors", async () => {
    const ingest = vi.fn();
    const log = logger();
    const module = createRinovyxRinaProspectWorkerModule({
      listEligibleSellers: async () => sellers.slice(0, 1),
      getApprovedAdapters: async () => [],
      queueForSeller: () => ({ ingest: async (...args: Parameters<typeof ingest>) => { ingest(...args); return { inserted: 0, refreshed: 0 }; } })
    }, log, { intervalMs: 60_000 });

    await module.start?.({} as never);
    await module.stop?.({} as never);

    expect(ingest).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it("contains seller-specific failures and continues processing other tenants", async () => {
    const visited: string[] = [];
    const log = logger();
    const module = createRinovyxRinaProspectWorkerModule({
      listEligibleSellers: async () => sellers,
      getApprovedAdapters: async scope => {
        if (scope.tenantId === "tenant-a") throw new Error("token=TOP_SECRET https://private.example/prospect?id=42");
        return [];
      },
      queueForSeller: scope => {
        visited.push(scope.tenantId);
        return { ingest: vi.fn() };
      }
    }, log, { intervalMs: 60_000, concurrency: 1 });

    await module.start?.({} as never);
    await module.stop?.({} as never);

    expect(visited).toEqual(["tenant-b"]);
    expect(log.error).toHaveBeenCalledTimes(1);
    const serializedLogs = JSON.stringify(log.error.mock.calls);
    expect(serializedLogs).not.toContain("TOP_SECRET");
    expect(serializedLogs).not.toContain("private.example");
    expect(serializedLogs).toContain('"errorType":"Error"');
  });

  it("redacts batch-level exception messages and stack-bearing error objects", async () => {
    const log = logger();
    const module = createRinovyxRinaProspectWorkerModule({
      listEligibleSellers: async () => { throw new Error("authorization=VERY_SECRET https://private.example/internal"); },
      getApprovedAdapters: async () => [],
      queueForSeller: () => ({ ingest: async () => ({ inserted: 0, refreshed: 0 }) })
    }, log, { intervalMs: 60_000 });

    await module.start?.({} as never);
    await module.stop?.({} as never);

    const serializedLogs = JSON.stringify(log.error.mock.calls);
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(serializedLogs).not.toContain("VERY_SECRET");
    expect(serializedLogs).not.toContain("private.example");
    expect(serializedLogs).toContain('"errorType":"Error"');
  });

  it("rejects malformed or oversized seller targets before connector access", async () => {
    const getAdapters = vi.fn();
    const module = createRinovyxRinaProspectWorkerModule({
      listEligibleSellers: async () => [{ ...sellers[0]!, subjectId: "not-a-uuid" }],
      getApprovedAdapters: getAdapters,
      queueForSeller: () => ({ ingest: async () => ({ inserted: 0, refreshed: 0 }) })
    }, logger());

    await module.start?.({} as never);
    await module.stop?.({} as never);

    expect(getAdapters).not.toHaveBeenCalled();
  });

  it("applies exponential retry backoff after batch-level failures and cancels it on stop", async () => {
    vi.useFakeTimers();
    try {
      const listEligibleSellers = vi.fn(async () => {
        throw new Error("temporary worker dependency failure");
      });
      const log = logger();
      const module = createRinovyxRinaProspectWorkerModule({
        listEligibleSellers,
        getApprovedAdapters: async () => [],
        queueForSeller: () => ({ ingest: async () => ({ inserted: 0, refreshed: 0 }) })
      }, log, { intervalMs: 60_000 });

      await module.start?.({} as never);
      expect(listEligibleSellers).toHaveBeenCalledTimes(1);
      expect(log.error).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(119_999);
      expect(listEligibleSellers).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(listEligibleSellers).toHaveBeenCalledTimes(2);
      expect(log.error).toHaveBeenCalledTimes(2);

      await module.stop?.({} as never);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(listEligibleSellers).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects unsafe scheduling and concurrency bounds", () => {
    expect(() => createRinovyxRinaProspectWorkerModule({
      listEligibleSellers: async () => [],
      getApprovedAdapters: async () => [],
      queueForSeller: () => ({ ingest: vi.fn() })
    }, logger(), { concurrency: 99 })).toThrow(/concurrency/);
  });
});
