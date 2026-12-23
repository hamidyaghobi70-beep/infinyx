import { describe, expect, it, vi } from "vitest";
import { discoverRinovyxRinaProspects, type RinovyxRinaProspectAdapter } from "../../src/core/rinovyx-rina-prospect-discovery.js";
import type { RinovyxRinaLeadSignal } from "../../src/core/rinovyx-rina-lead-scoring.js";

const signal: RinovyxRinaLeadSignal = {
  source: "instagram",
  publicUrl: "https://www.instagram.com/p/public-evidence/",
  observedAt: "2026-12-23T10:00:00.000Z",
  categoryMatch: "exact",
  intent: "asking_for_price",
  sellerCanFulfil: true,
  sourceAllowsBusinessUse: true,
  explicitBusinessContactInvitation: true
};

describe("Rina dual-track prospect discovery", () => {
  it("runs related-page and buyer-intent searches as separate bounded tracks", async () => {
    const discover = vi.fn(async (_input: { readonly mode: "related_pages" | "buyer_intent"; readonly query: string; readonly category: string; readonly limit: number; readonly signal: AbortSignal }) => [signal]);
    const adapters: RinovyxRinaProspectAdapter[] = [
      { source: "instagram", enabled: true, authorization: { businessUseApproved: true, approvalReference: "META-REVIEW-001" }, supportedModes: ["related_pages", "buyer_intent"], maxResults: 10, discover }
    ];
    const results = await discoverRinovyxRinaProspects({
      adapters, query: "کیف چرمی", category: "apparel_bags_shoes",
      now: new Date("2026-12-23T11:00:00.000Z")
    });
    expect(results.map(item => item.mode)).toEqual(["related_pages", "buyer_intent"]);
    expect(results.every(item => item.status === "completed" && item.candidates.length === 1)).toBe(true);
    expect(discover).toHaveBeenCalledTimes(2);
    expect(discover.mock.calls.map(call => call[0].mode)).toEqual(["related_pages", "buyer_intent"]);
  });

  it("runs only the discovery modes explicitly enabled by the seller", async () => {
    const discover = vi.fn(async () => [signal]);
    const results = await discoverRinovyxRinaProspects({
      adapters: [{
        source: "instagram", enabled: true,
        authorization: { businessUseApproved: true, approvalReference: "META-REVIEW-001" },
        supportedModes: ["related_pages", "buyer_intent"], maxResults: 5, discover
      }],
      query: "کیف", category: "apparel_bags_shoes", modes: ["buyer_intent"]
    });
    expect(results.map(item => item.mode)).toEqual(["buyer_intent"]);
    expect(discover).toHaveBeenCalledTimes(1);
    expect(discover.mock.calls[0]?.[0].mode).toBe("buyer_intent");
    await expect(discoverRinovyxRinaProspects({
      adapters: [], query: "کیف", category: "apparel_bags_shoes",
      modes: ["buyer_intent", "buyer_intent"]
    })).rejects.toThrow(/modes/);
  });

  it("does not claim a search occurred when no approved source is enabled", async () => {
    const results = await discoverRinovyxRinaProspects({
      adapters: [{ source: "instagram", enabled: false, authorization: { businessUseApproved: true, approvalReference: "META-REVIEW-001" }, supportedModes: ["related_pages", "buyer_intent"], maxResults: 10, discover: async () => [signal] }],
      query: "کیف", category: "apparel_bags_shoes"
    });
    expect(results.map(item => item.status)).toEqual(["no_sources", "no_sources"]);
    expect(results.every(item => item.sourcesQueried === 0 && item.candidates.length === 0)).toBe(true);
  });

  it("isolates source failure per track and filters unauthorized source results", async () => {
    const adapter: RinovyxRinaProspectAdapter = {
      source: "instagram",
      enabled: true,
      authorization: { businessUseApproved: true, approvalReference: "META-REVIEW-001" },
      supportedModes: ["related_pages", "buyer_intent"],
      maxResults: 10,
      discover: async ({ mode }) => {
        if (mode === "related_pages") throw new Error("provider unavailable");
        return [signal, { ...signal, sourceAllowsBusinessUse: false }];
      }
    };
    const results = await discoverRinovyxRinaProspects({
      adapters: [adapter], query: "کیف", category: "apparel_bags_shoes"
    });
    expect(results[0]).toMatchObject({ status: "partial", sourcesUnavailable: ["instagram"], candidates: [] });
    expect(results[1]).toMatchObject({ status: "completed", candidates: [{ signal }] });
  });

  it("rejects unbounded seller input and adapter fan-out", async () => {
    const adapter: RinovyxRinaProspectAdapter = { source: "instagram", enabled: true, authorization: { businessUseApproved: true, approvalReference: "META-REVIEW-001" }, supportedModes: ["related_pages", "buyer_intent"], maxResults: 10, discover: async () => [] };
    await expect(discoverRinovyxRinaProspects({ adapters: [adapter], query: "x".repeat(161), category: "bags" })).rejects.toThrow();
    await expect(discoverRinovyxRinaProspects({ adapters: Array(8).fill(adapter), query: "کیف", category: "bags" })).rejects.toThrow();
  });
  it("fails closed when commercial-use approval is missing or expired", async () => {
    const discover = vi.fn(async () => [signal]);
    const results = await discoverRinovyxRinaProspects({
      adapters: [{
        source: "instagram", enabled: true,
        authorization: { businessUseApproved: false, approvalReference: "NOT-APPROVED" },
        supportedModes: ["related_pages", "buyer_intent"], maxResults: 10, discover
      }],
      query: "کیف", category: "apparel_bags_shoes",
      now: new Date("2026-12-23T11:00:00.000Z")
    });
    expect(results.map(item => item.status)).toEqual(["no_sources", "no_sources"]);
    expect(discover).not.toHaveBeenCalled();

    const expired = await discoverRinovyxRinaProspects({
      adapters: [{
        source: "instagram", enabled: true,
        authorization: {
          businessUseApproved: true, approvalReference: "EXPIRED-APPROVAL",
          expiresAt: "2026-12-22T00:00:00.000Z"
        },
        supportedModes: ["related_pages", "buyer_intent"], maxResults: 10, discover
      }],
      query: "کیف", category: "apparel_bags_shoes",
      now: new Date("2026-12-23T11:00:00.000Z")
    });
    expect(expired.map(item => item.status)).toEqual(["no_sources", "no_sources"]);
    expect(discover).not.toHaveBeenCalled();
  });

  it("does not call an adapter for discovery modes it does not support", async () => {
    const discover = vi.fn(async () => [signal]);
    const results = await discoverRinovyxRinaProspects({
      adapters: [{
        source: "instagram", enabled: true,
        authorization: { businessUseApproved: true, approvalReference: "META-REVIEW-001" },
        supportedModes: ["buyer_intent"], maxResults: 3, discover
      }],
      query: "کیف", category: "apparel_bags_shoes",
      now: new Date("2026-12-23T11:00:00.000Z")
    });
    expect(results[0]).toMatchObject({ status: "no_sources", sourcesQueried: 0 });
    expect(results[1]).toMatchObject({ status: "completed", sourcesQueried: 1 });
    expect(discover).toHaveBeenCalledTimes(1);
    expect(discover.mock.calls[0]?.[0]).toMatchObject({ mode: "buyer_intent", limit: 3 });
  });

  it("times out a stalled provider without blocking the other discovery track", async () => {
    const adapter: RinovyxRinaProspectAdapter = {
      source: "instagram",
      enabled: true,
      authorization: { businessUseApproved: true, approvalReference: "META-REVIEW-001" },
      supportedModes: ["related_pages", "buyer_intent"],
      maxResults: 10,
      discover: async ({ mode }) => mode === "related_pages"
        ? new Promise<readonly RinovyxRinaLeadSignal[]>(() => undefined)
        : [signal]
    };
    const results = await discoverRinovyxRinaProspects({
      adapters: [adapter], query: "کیف", category: "apparel_bags_shoes", timeoutMs: 250,
      now: new Date("2026-12-23T11:00:00.000Z")
    });
    expect(results[0]).toMatchObject({ status: "partial", sourcesUnavailable: ["instagram"], candidates: [] });
    expect(results[1]).toMatchObject({ status: "completed", candidates: [{ signal }] });
  });
});
