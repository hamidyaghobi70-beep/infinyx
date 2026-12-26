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
  const calls = { reserve: [] as unknown[], outcome: [] as unknown[], provider: 0, order: [] as string[] };
  const registry: RinovyxRinaSourceUsagePort = {
    listEligibleSources: vi.fn(async () => [entry]),
    reserveUsage: vi.fn(async (value: Parameters<RinovyxRinaSourceUsagePort["reserveUsage"]>[0]) => { calls.order.push("reserve"); calls.reserve.push(value); return true; }),
    recordOutcome: vi.fn(async (value: Parameters<RinovyxRinaSourceUsagePort["recordOutcome"]>[0]) => { calls.order.push("outcome"); calls.outcome.push(value); }),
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

  it("never resolves arbitrary process environment names as provider secrets", async () => {
    const secretResolver = { resolve: vi.fn(async () => "must-not-be-read") };
    const factory = { create: vi.fn(() => ({ discover: vi.fn(async () => [signal]) })) };
    const resolver = createRinovyxRinaApprovedAdapterResolver({
      registry: {
        listEligibleSources: vi.fn(async () => [{ ...entry, secretReferenceName: "DATABASE_URL" }]),
        reserveUsage: vi.fn(async () => true),
        recordOutcome: vi.fn(async () => undefined)
      },
      secretResolver,
      factories: { web: factory }
    });
    const adapters = await resolver.getApprovedAdapters({
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111"
    });
    expect(adapters).toHaveLength(0);
    expect(secretResolver.resolve).not.toHaveBeenCalled();
    expect(factory.create).not.toHaveBeenCalled();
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
      source: "web", tenantId: "tenant-a", subjectId: "11111111-1111-4111-8111-111111111111", mode: "buyer_intent",
      outcome: "succeeded", resultCount: 1
    });
    expect(calls.order).toEqual(["reserve", "outcome"]);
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
    // A provider exception must be recorded as a failed, zero-result reservation.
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

  it("does not reserve quota or call a provider when the request is already aborted", async () => {
    const { resolver, registry, calls } = setup();
    const adapters = await resolver.getApprovedAdapters({
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111"
    });
    const controller = new AbortController();
    controller.abort();
    await expect(adapters[0]!.discover({
      mode: "buyer_intent", query: "shoes", category: "footwear", limit: 3,
      signal: controller.signal
    })).rejects.toMatchObject({ name: "AbortError" });
    expect(registry.reserveUsage).not.toHaveBeenCalled();
    expect(calls.provider).toBe(0);
    expect(registry.recordOutcome).not.toHaveBeenCalled();
  });

  it("records a reserved request as failed if cancellation arrives before provider dispatch", async () => {
    let resolveReservation: ((reserved: boolean) => void) | undefined;
    const reserveUsage = vi.fn(() => new Promise<boolean>(resolve => { resolveReservation = resolve; }));
    const { resolver, registry, calls } = setup({ reserveUsage });
    const adapters = await resolver.getApprovedAdapters({
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111"
    });
    const controller = new AbortController();
    const pending = adapters[0]!.discover({
      mode: "buyer_intent", query: "shoes", category: "footwear", limit: 3,
      signal: controller.signal
    });
    expect(reserveUsage).toHaveBeenCalledOnce();
    controller.abort();
    resolveReservation!(true);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(calls.provider).toBe(0);
    expect(registry.recordOutcome).toHaveBeenCalledWith(expect.objectContaining({
      outcome: "failed", resultCount: 0
    }));
  });


  it("discards provider results if cancellation occurs while a provider ignores its signal", async () => {
    const base = setup();
    let resolveProvider: ((rows: readonly RinovyxRinaLeadSignal[]) => void) | undefined;
    const discover = vi.fn(() => new Promise<readonly RinovyxRinaLeadSignal[]>(resolve => {
      resolveProvider = resolve;
    }));
    const resolver = createRinovyxRinaApprovedAdapterResolver({
      registry: base.registry,
      secretResolver: { resolve: vi.fn(async () => null) },
      factories: { web: { create: () => ({ discover }) } }
    });
    const adapters = await resolver.getApprovedAdapters({
      tenantId: "tenant-a",
      subjectId: "11111111-1111-4111-8111-111111111111"
    });
    const controller = new AbortController();
    const pending = adapters[0]!.discover({
      mode: "buyer_intent", query: "shoes", category: "footwear", limit: 3,
      signal: controller.signal
    });
    // The resolver awaits durable quota reservation before dispatching the provider.
    // Wait for that asynchronous boundary so this test aborts during provider execution.
    await vi.waitFor(() => expect(discover).toHaveBeenCalledOnce());
    controller.abort();
    resolveProvider!([signal]);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(base.registry.recordOutcome).toHaveBeenCalledWith(expect.objectContaining({
      outcome: "failed", resultCount: 0
    }));
    expect(base.registry.recordOutcome).not.toHaveBeenCalledWith(expect.objectContaining({
      outcome: "succeeded"
    }));
  });

});
