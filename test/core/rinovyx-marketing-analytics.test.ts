import { describe, expect, it } from "vitest";
import { evaluateMarketingExperiment, summarizeMarketingFunnel, type MarketingFunnelEvent } from "../../src/core/rinovyx-marketing-analytics.js";

const event = (overrides: Partial<MarketingFunnelEvent> = {}): MarketingFunnelEvent => ({
  eventId: "event-1", campaignId: "campaign-a", variantId: "A",
  type: "storefront_visit", occurredAt: "2026-12-15T00:00:00.000Z",
  source: "seller-link", ...overrides
});

describe("RINOVYX marketing analytics module", () => {
  it("deduplicates event identifiers and isolates the requested campaign", () => {
    const result = summarizeMarketingFunnel("campaign-a", [
      event(), event({ type: "product_view" }),
      event({ eventId: "event-2", campaignId: "campaign-b" }),
      event({ eventId: "event-3", occurredAt: "invalid" })
    ]);
    expect(result.uniqueEvents).toBe(1);
    expect(result.counts.storefront_visit).toBe(1);
    expect(result.counts.product_view).toBe(0);
  });

  it("labels event-volume ratios as non-user conversion measures", () => {
    const result = summarizeMarketingFunnel("campaign-a", [
      event(), event({ eventId: "event-2", type: "product_view" })
    ]);
    expect(result.productViewEventsPerVisitEvent).toBe(1);
    expect(result.attributionWarning).toContain("نرخ تبدیل کاربر یکتا");
  });

  it("rejects malformed or underpowered experiments", () => {
    expect(evaluateMarketingExperiment([
      { variantId: "A", eligibleVisits: 100, purchaseInquiries: 10 }
    ]).status).toBe("insufficient_data");
    expect(evaluateMarketingExperiment([
      { variantId: "A", eligibleVisits: 10, purchaseInquiries: 2 },
      { variantId: "B", eligibleVisits: 10, purchaseInquiries: 1 }
    ]).status).toBe("insufficient_data");
  });

  it("never promotes a candidate experiment without owner review", () => {
    const result = evaluateMarketingExperiment([
      { variantId: "A", eligibleVisits: 1000, purchaseInquiries: 300 },
      { variantId: "B", eligibleVisits: 1000, purchaseInquiries: 100 }
    ]);
    expect(result.status).toBe("candidate_winner");
    expect(result.requiresOwnerReview).toBe(true);
  });
});