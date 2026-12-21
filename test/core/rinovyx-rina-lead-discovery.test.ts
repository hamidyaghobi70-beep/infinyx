import { describe, expect, it, vi } from "vitest";
import { discoverRinovyxRinaLeads, type RinovyxRinaLeadSourceAdapter } from "../../src/core/rinovyx-rina-lead-discovery.js";
import type { RinovyxRinaLeadSignal } from "../../src/core/rinovyx-rina-lead-scoring.js";

const candidate: RinovyxRinaLeadSignal = { source: "instagram", publicUrl: "https://www.instagram.com/p/public-post/", observedAt: "2026-12-18T10:00:00.000Z", categoryMatch: "exact", intent: "asking_for_price", sellerCanFulfil: true, sourceAllowsBusinessUse: true, explicitBusinessContactInvitation: true };

describe("Rina permissioned multi-source lead discovery", () => {
  it("queries enabled adapters, rejects source mismatch and ranks permitted candidates", async () => {
    const discover = vi.fn(async () => [candidate, { ...candidate, source: "facebook" as const }]);
    const adapters: RinovyxRinaLeadSourceAdapter[] = [{ source: "instagram", enabled: true, discover }];
    const result = await discoverRinovyxRinaLeads({ adapters, query: "کیف زنانه", category: "bags_shoes", now: new Date("2026-12-18T12:00:00.000Z") });
    expect(result.status).toBe("completed");
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.assessment.maySendOutreach).toBe(false);
    expect(discover).toHaveBeenCalledTimes(1);
  });
  it("returns no_sources without pretending that a search happened", async () => {
    const result = await discoverRinovyxRinaLeads({ adapters: [], query: "کفش", category: "bags_shoes" });
    expect(result).toMatchObject({ status: "no_sources", sourcesQueried: 0, candidates: [] });
  });
  it("reports partial availability when a connector fails", async () => {
    const adapters: RinovyxRinaLeadSourceAdapter[] = [
      { source: "instagram", enabled: true, discover: async () => [candidate] },
      { source: "facebook", enabled: true, discover: async () => { throw new Error("provider unavailable"); } }
    ];
    const result = await discoverRinovyxRinaLeads({ adapters, query: "خریدار", category: "bags_shoes" });
    expect(result.status).toBe("partial");
    expect(result.sourcesUnavailable).toEqual(["facebook"]);
    expect(result.candidates).toHaveLength(1);
  });
  it("rejects excessive adapters and suppresses duplicate source registrations", async () => {
    const duplicate = { source: "instagram" as const, enabled: true, discover: async () => [candidate] };
    const result = await discoverRinovyxRinaLeads({ adapters: [duplicate, duplicate], query: "کیف", category: "bags_shoes" });
    expect(result.sourcesQueried).toBe(1);
    await expect(discoverRinovyxRinaLeads({ adapters: Array(8).fill(duplicate), query: "کیف", category: "bags_shoes" })).rejects.toThrow();
  });
});
