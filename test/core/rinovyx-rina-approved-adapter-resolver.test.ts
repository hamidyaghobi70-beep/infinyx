import { describe, expect, it, vi } from "vitest";
import type { RinovyxRinaLeadSignal } from "../../src/core/rinovyx-rina-lead-scoring.js";
import {
  createRinovyxRinaApprovedAdapterResolver,
  type RinovyxRinaApprovedSourceConfig,
  type RinovyxRinaSourceUsagePort
} from "../../src/core/rinovyx-rina-approved-adapter-resolver.js";

const entry: RinovyxRinaApprovedSourceConfig = {
  source: "web",
  supportedModes: ["buyer_intent"],
  approvalReference: "legal-review-2026-01",
  approvalExpiresAt: null,
  secretReferenceName: null,
  maxResults: 5,
  configRevision: 1
};

const signal: RinovyxRinaLeadSignal = {
  source: "web",
  publicUrl: "https://example.test/public/request?utm_source=sample",
  observedAt: new Date().toISOString(),
  intent: "looking_to_buy",
  categoryMatch: "exact",
  sellerCanFulfil: true,
  sourceAllowsBusinessUse: true,
  explicitBusinessContactInvitation: true
};

function setup(overrides: Partial<RinovyxRinaSourceUsagePort> = {}) {
  const calls = { reserve: [] as unknown[], outcome: [] as unknown[], provider: 0 };
  const registry: RinovyxRinaSourceUsagePort = {
    listEligibleSources: vi.fn(async () => [entry]),
    reserveUsage: vi.fn(async value => { calls.reserve.push(value); return true; }),
    recordOutcome: vi.fn(async value => { calls.outcome.push(value); }),
    ...overrides
  };
  const factory = {
    create: vi.fn(() => ({
      discover: vi.fn(async () => { calls.provider += 1; return [signal]; })
    }))
  };
  const resolver = createRinovyxRinaApprovedAdapterResolver({
    registry,
    secretResolver: { resolve: vi.fn(async () => null) },
    factories: { web: factory }
  });
  return { resolver, registry, factory, calls };
}

describe("Rina approved adapter resolver", () => {
  it("creates only adapters backed by approved registry entries and factories", async () => {
    const { resolver, registry } = setup();
    const adapters = await resolver.getApprovedAdapters({
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111"
    });
    expect(registry.listEligibleSources).toHaveBeenCalledOnce();
    expect(adapters).toHaveLength(1);
    expect(adapters[0]).toMatchObject({
      source: "web",
      enabled: true,
      authorization: { businessUseApproved: true, approvalReference: "legal-review-2026-01" },
      supportedModes: ["buyer_intent"],
      maxResults: 5
    });
  });

  it("reserves quota before provider execution and records successful result count", async () => {
    const { resolver, calls, registry } = setup();
    const adapters = await resolver.getApprovedAdapters({
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111"
    });
    const result = await adapters[0]!.discover({
      mode: "buyer_intent", query: "shoes", category: "footwear", limit: 3,
      signal: new AbortController().signal
    });
    expect(result).toHaveLength(1);
    expect(calls.reserve).toHaveLength(1);
    expect(calls.outcome).toHaveLength(1);
    expect(calls.outcome[0]).toMatchObject({
      source: "web", tenantId: "tenant-a", mode: "buyer_intent",
      outcome: "succeeded", resultCount: 1
    });
    expect(registry.reserveUsage).toHaveBeenCalledBefore(registry.recordOutcome as never);
  });

  it("does not call a provider when durable quota reservation is denied", async () => {
    const { resolver, calls, registry } = setup({
      reserveUsage: vi.fn(async () => false)
    });
    const adapters = await resolver.getApprovedAdapters({
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111"
    });
    await expect(adapters[0]!.discover({
      mode: "buyer_intent", query: "shoes", category: "footwear", limit: 3,
      signal: new AbortController().signal
    })).rejects.toThrow(/quota/u);
    expect(calls.provider).toBe(0);
    expect(registry.recordOutcome).not.toHaveBeenCalled();
  });

  it("records provider failures as failed reservations", async () => {
    const { resolver, calls } = setup();
    const adapters = await resolver.getApprovedAdapters({
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111"
    });
    const provider = (adapters[0]!.discover as unknown as ReturnType<typeof vi.fn>);
    void provider;
    // Replace the factory response before resolving a fresh adapter set.
    const failing = setup();
    const failingResolver = createRinovyxRinaApprovedAdapterResolver({
      registry: failing.registry,
      secretResolver: { resolve: vi.fn(async () => null) },
      factories: { web: { create: () => ({ discover: async () => { throw new Error("provider_down"); } }) } }
    });
    const failingAdapters = await failingResolver.getApprovedAdapters({
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111"
    });
    await expect(failingAdapters[0]!.discover({
      mode: "buyer_intent", query: "shoes", category: "footwear", limit: 3,
      signal: new AbortController().signal
    })).rejects.toThrow("provider_down");
    expect(failing.calls.outcome).toHaveLength(1);
    expect(failing.calls.outcome[0]).toMatchObject({ outcome: "failed", resultCount: 0 });
  });

  it("rejects cross-seller malformed scopes before reading the registry", async () => {
    const { resolver, registry } = setup();
    await expect(resolver.getApprovedAdapters({
      tenantId: "tenant-a",
      subjectId: "not-a-uuid"
    })).rejects.toThrow(/scope/u);
    expect(registry.listEligibleSources).not.toHaveBeenCalled();
  });
});
