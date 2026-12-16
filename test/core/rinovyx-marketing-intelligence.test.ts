import { describe, expect, it } from "vitest";
import {
  buildMarketingStrategy,
  evaluateMarketingExperiment,
  summarizeMarketingFunnel
} from "../../src/core/rinovyx-marketing-intelligence.js";

describe("RINOVYX marketing intelligence", () => {
  it("selects channel strategy and category evidence gaps without inventing facts", () => {
    const result = buildMarketingStrategy({
      channel: "instagram",
      productName: "مانتو لینن",
      evidence: { category: "پوشاک", facts: ["جنس پارچه لینن", "رنگ کرم"] }
    });
    expect(result.publishMode).toBe("draft_only");
    expect(result.primaryMetric).toBe("storefront_visit");
    expect(result.requiredEvidence).toContain("اندازه یا سایز");
    expect(result.confidence).toBe("low");
  });

  it("recognizes a plain material description as evidence for clothing and jewelry", () => {
    const clothing = buildMarketingStrategy({
      channel: "instagram",
      productName: "مانتو لینن",
      evidence: { category: "پوشاک", facts: ["پارچه لینن", "سایز ۳۸ تا ۴۴", "رنگ آبی"] }
    });
    expect(clothing.requiredEvidence).toEqual([]);

    const jewelry = buildMarketingStrategy({
      channel: "instagram",
      productName: "دستبند",
      evidence: { category: "زیورآلات", facts: ["ساخته‌شده از استیل", "ابعاد ۲۰ سانتی‌متر", "روش نگهداری خشک"] }
    });
    expect(jewelry.requiredEvidence).toEqual([]);
  });

  it("recognizes natural product-fact aliases instead of falsely flagging missing evidence", () => {
    const result = buildMarketingStrategy({
      channel: "instagram",
      productName: "پیراهن",
      evidence: { category: "پوشاک", facts: ["جنس نخ پنبه", "سایز ۳۸ تا ۴۴", "رنگ آبی"] }
    });
    expect(result.requiredEvidence).toEqual([]);
  });

  it("selects child-product evidence without inventing safety or age claims", () => {
    const result = buildMarketingStrategy({
      channel: "website",
      productName: "اسباب بازی چوبی",
      evidence: { category: "اسباب‌بازی و محصولات کودک", facts: ["جنس چوب", "ابعاد ۲۰ سانتی‌متر"] }
    });
    expect(result.requiredEvidence).toContain("رده سنی اعلام‌شده");
    expect(result.requiredEvidence).toContain("اجزای همراه");
    expect(result.publishMode).toBe("draft_only");
  });

  it("recognizes declared child-product age, materials, components, and dimensions", () => {
    const result = buildMarketingStrategy({
      channel: "website",
      productName: "اسباب بازی چوبی",
      evidence: {
        category: "اسباب‌بازی و محصولات کودک",
        facts: ["رده سنی ۳ سال به بالا", "جنس چوب", "قطعات همراه شامل مهره‌ها", "ابعاد ۲۰ سانتی‌متر"]
      }
    });
    expect(result.requiredEvidence).toEqual([]);
  });

  it("uses a purchase-intent goal without claiming sales causality", () => {
    const result = buildMarketingStrategy({
      channel: "referral",
      productName: "دفتر",
      sellerGoal: "purchase_intent",
      evidence: { category: "نوشت‌افزار", facts: [] }
    });
    expect(result.primaryMetric).toBe("purchase_inquiry");
    expect(result.metricAvailability).toBe("requires_instrumentation");
    expect(result.objective).toContain("درخواست خرید");
  });

  it("changes creative execution guidance to match awareness, consideration, and purchase-intent goals", () => {
    const base = {
      channel: "instagram" as const,
      productName: "کیف دست‌دوز",
      evidence: { category: "کیف و پوشاک", facts: ["جنس چرم مصنوعی", "ابعاد ۲۰ در ۱۵", "رنگ قهوه‌ای"] }
    };
    const awareness = buildMarketingStrategy({ ...base, sellerGoal: "awareness" });
    const consideration = buildMarketingStrategy({ ...base, sellerGoal: "consideration" });
    const purchase = buildMarketingStrategy({ ...base, sellerGoal: "purchase_intent" });
    expect(new Set([awareness.recommendedCreative, consideration.recommendedCreative, purchase.recommendedCreative]).size).toBe(3);
    expect(awareness.recommendedCreative).toContain("هدف آگاهی");
    expect(consideration.recommendedCreative).toContain("هدف ارزیابی");
    expect(purchase.recommendedCreative).toContain("هدف درخواست خرید");
    expect(purchase.recommendedCreative).toContain("فوریت یا تخفیف نساز");
  });

  it("deduplicates funnel events and excludes malformed or other-campaign events", () => {
    const events = [
      { eventId: "1", campaignId: "c1", variantId: "a", type: "storefront_visit" as const, occurredAt: "2026-12-15T10:00:00Z", source: "qr" },
      { eventId: "1", campaignId: "c1", variantId: "a", type: "storefront_visit" as const, occurredAt: "2026-12-15T10:00:00Z", source: "qr" },
      { eventId: "2", campaignId: "c1", variantId: "a", type: "product_view" as const, occurredAt: "2026-12-15T10:01:00Z" },
      { eventId: "3", campaignId: "c1", variantId: "a", type: "purchase_inquiry" as const, occurredAt: "2026-12-15T10:02:00Z" },
      { eventId: "4", campaignId: "other", variantId: "a", type: "order_completed" as const, occurredAt: "2026-12-15T10:03:00Z" },
      { eventId: "5", campaignId: "c1", variantId: "a", type: "order_completed" as const, occurredAt: "invalid" }
    ];
    const result = summarizeMarketingFunnel("c1", events);
    expect(result.uniqueEvents).toBe(3);
    expect(result.counts.storefront_visit).toBe(1);
    expect(result.productViewEventsPerVisitEvent).toBe(1);
    expect(result.purchaseInquiryEventsPerProductViewEvent).toBe(1);
    expect(result.completedOrderEventsPerInquiryEvent).toBe(0);
    expect(result.variants.a.storefront_visit).toBe(1);
    expect(result.variants.a.purchase_inquiry).toBe(1);
    expect(result.attributionWarning).toContain("علت قطعی خرید");
  });

  it("labels event-volume ratios honestly when repeated events exceed visit counts", () => {
    const result = summarizeMarketingFunnel("c1", [
      { eventId: "visit-1", campaignId: "c1", variantId: "a", type: "storefront_visit", occurredAt: "2026-12-15T10:00:00Z" },
      { eventId: "view-1", campaignId: "c1", variantId: "a", type: "product_view", occurredAt: "2026-12-15T10:01:00Z" },
      { eventId: "view-2", campaignId: "c1", variantId: "a", type: "product_view", occurredAt: "2026-12-15T10:02:00Z" }
    ]);
    expect(result.productViewEventsPerVisitEvent).toBe(2);
    expect(result.attributionWarning).toContain("نسبت حجم رویدادها هستند، نه نرخ تبدیل کاربر یکتا");
  });

  it("does not name an experiment winner before minimum sample size", () => {
    const result = evaluateMarketingExperiment([
      { variantId: "a", eligibleVisits: 29, purchaseInquiries: 8 },
      { variantId: "b", eligibleVisits: 40, purchaseInquiries: 5 }
    ]);
    expect(result.status).toBe("insufficient_data");
    expect(result.recommendedVariantId).toBeNull();
    expect(result.requiresOwnerReview).toBe(true);
  });

  it("does not call a tiny observed difference a winner without statistical evidence", () => {
    const result = evaluateMarketingExperiment([
      { variantId: "a", eligibleVisits: 30, purchaseInquiries: 1 },
      { variantId: "b", eligibleVisits: 30, purchaseInquiries: 0 }
    ]);
    expect(result.status).toBe("no_clear_winner");
    expect(result.recommendedVariantId).toBeNull();
  });

  it("rejects duplicate variant identifiers", () => {
    const result = evaluateMarketingExperiment([
      { variantId: "same", eligibleVisits: 50, purchaseInquiries: 15 },
      { variantId: "same", eligibleVisits: 50, purchaseInquiries: 5 }
    ]);
    expect(result.status).toBe("insufficient_data");
  });

  it("only reports a candidate winner after minimum sample and uplift gates", () => {
    const result = evaluateMarketingExperiment([
      { variantId: "a", eligibleVisits: 50, purchaseInquiries: 15 },
      { variantId: "b", eligibleVisits: 50, purchaseInquiries: 5 }
    ]);
    expect(result.status).toBe("candidate_winner");
    expect(result.recommendedVariantId).toBe("a");
    expect(result.requiresOwnerReview).toBe(true);
  });

  it("does not allow experiment comparison with more than two variants", () => {
    const result = evaluateMarketingExperiment([
      { variantId: "a", eligibleVisits: 50, purchaseInquiries: 15 },
      { variantId: "b", eligibleVisits: 50, purchaseInquiries: 5 },
      { variantId: "c", eligibleVisits: 50, purchaseInquiries: 4 }
    ]);
    expect(result.status).toBe("insufficient_data");
    expect(result.recommendedVariantId).toBeNull();
  });

  it("safely aggregates hostile variant and source labels without prototype mutation", () => {
    const result = summarizeMarketingFunnel("c1", [
      { eventId: "safe-1", campaignId: "c1", variantId: "__proto__", type: "storefront_visit", occurredAt: "2026-12-15T10:00:00Z", source: "__proto__" },
      { eventId: "safe-2", campaignId: "c1", variantId: "constructor", type: "product_view", occurredAt: "2026-12-15T10:01:00Z" }
    ]);
    expect(result.variants["__proto__"]?.storefront_visit).toBe(1);
    expect(result.variants.constructor?.product_view).toBe(1);
    expect(result.sourceCounts["__proto__"]).toBe(1);
    expect(Object.getPrototypeOf(result.variants)).toBeNull();
    expect(Object.getPrototypeOf(result.sourceCounts)).toBeNull();
  });

  it("uses the shared versioned vertical pack and fails closed for unknown categories", () => {
    const apparel = buildMarketingStrategy({
      channel: "instagram", productName: "مانتو",
      evidence: { category: "پوشاک", facts: ["جنس پارچه", "سایز ۳۸", "رنگ مشکی"] }
    });
    expect(apparel.verticalId).toBe("apparel");
    expect(apparel.verticalKnown).toBe(true);
    expect(apparel.verticalPackVersion).toBe("1.0.0");
    expect(apparel.requiredEvidence).toEqual([]);

    const unknown = buildMarketingStrategy({
      channel: "website", productName: "خدمت ناشناخته",
      evidence: { category: "حوزه تخصصی ناشناخته", facts: ["محصول: خدمت"] }
    });
    expect(unknown.verticalId).toBe("general");
    expect(unknown.verticalKnown).toBe(false);
    expect(unknown.prohibitedInferences.length).toBeGreaterThan(0);
    expect(unknown.requiredEvidence).toContain("نوع محصول یا خدمت");
  });

  it("resolves canonical English category identifiers as well as Persian labels", () => {
    const result = buildMarketingStrategy({
      channel: "website", productName: "T-shirt",
      evidence: { category: "apparel", facts: ["جنس: cotton", "سایز: M", "رنگ: blue"] }
    });
    expect(result.verticalId).toBe("apparel");
    expect(result.verticalKnown).toBe(true);
    expect(result.requiredEvidence).toEqual([]);
  });


});
