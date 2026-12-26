import { describe, expect, it } from "vitest";
import { assessRinovyxRinaLead, rankRinovyxRinaLeads, type RinovyxRinaLeadSignal } from "../../src/core/rinovyx-rina-lead-scoring.js";

const now = new Date("2026-12-18T12:00:00.000Z");
function signal(overrides: Partial<RinovyxRinaLeadSignal> = {}): RinovyxRinaLeadSignal {
  return { source: "instagram", publicUrl: "https://www.instagram.com/p/example/", observedAt: "2026-12-18T10:00:00.000Z", categoryMatch: "exact", intent: "looking_to_buy", sellerCanFulfil: true, sourceAllowsBusinessUse: true, explicitBusinessContactInvitation: true, duplicateKey: "post-1", ...overrides };
}

describe("Rina explainable lead qualification", () => {
  it("ranks a fresh, explicit, category-matched prospect as high priority", () => {
    const result = assessRinovyxRinaLead(signal(), now);
    expect(result.priority).toBe("high");
    expect(result.eligibleForSellerReview).toBe(true);
    expect(result.maySendOutreach).toBe(false);
    expect(result.confirmedCustomer).toBe(false);
  });
  it("discards data without a valid public URL or permission for business use", () => {
    expect(assessRinovyxRinaLead(signal({ publicUrl: "javascript:alert(1)" }), now).priority).toBe("discard");
    expect(assessRinovyxRinaLead(signal({ sourceAllowsBusinessUse: false }), now).eligibleForSellerReview).toBe(false);
  });
  it("reduces priority when fulfilment capability is not confirmed", () => {
    const result = assessRinovyxRinaLead(signal({ sellerCanFulfil: false }), now);
    expect(result.score).toBeLessThan(70);
    expect(result.reasons.some(reason => reason.includes("تأمین"))).toBe(true);
  });
  it("deduplicates both by provider key and canonical public URL", () => {
    const ranked = rankRinovyxRinaLeads([
      signal({ intent: "unknown", duplicateKey: undefined, publicUrl: "https://www.instagram.com/p/same/?utm_source=a" }),
      signal({ duplicateKey: undefined, publicUrl: "https://www.instagram.com/p/same/" }),
      signal({ intent: "asking_for_price", duplicateKey: "other" })
    ], now);
    expect(ranked[0]?.assessment.score).toBeGreaterThan(ranked[1]?.assessment.score ?? 0);
    expect(ranked[2]?.assessment.priority).toBe("discard");
    expect(ranked[2]?.assessment.reasons.some(reason => reason.includes("تکراری"))).toBe(true);
  });
  it("rejects implausibly future-dated prospect signals", () => {
    expect(assessRinovyxRinaLead(signal({ observedAt: "2026-12-19T00:00:00.000Z" }), now).priority).toBe("discard");
  });
  it("discards buying-intent evidence older than 30 days", () => {
    const result = assessRinovyxRinaLead(signal({ observedAt: "2026-11-17T11:59:59.000Z" }), now);
    expect(result.priority).toBe("discard");
    expect(result.reasons[0]).toContain("۳۰ روز");
  });
  it("fails closed on malformed runtime values even when a connector violates its TypeScript contract", () => {
    const malformed = { ...signal(), intent: "secret_intent" } as unknown as RinovyxRinaLeadSignal;
    expect(assessRinovyxRinaLead(malformed, now).priority).toBe("discard");
  });
});
