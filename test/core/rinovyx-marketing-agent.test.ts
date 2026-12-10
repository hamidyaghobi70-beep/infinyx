import { describe, expect, it } from "vitest";
import { createRinovyxMarketingPlan } from "../../src/core/rinovyx-marketing-agent.js";

const base = {
  storeName: "فروشگاه نمونه",
  businessDescription: "فروش محصولات مراقبت از پوست",
  websiteUrl: "https://example.test",
  productName: "کرم مرطوب‌کننده",
  productDescription: "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه.",
  priceMinorUnits: "1250000",
  currencyCode: "IRR",
  channel: "instagram" as const
};

describe("RINOVYX local-first marketing agent", () => {
  it("creates three distinct content angles without inventing product claims", () => {
    const plan = createRinovyxMarketingPlan(base);
    expect(plan.contentVariants).toHaveLength(3);
    expect(new Set(plan.contentVariants.map(item => item.angle)).size).toBe(3);
    expect(plan.contentVariants.every(item => item.primaryText.includes(base.productName))).toBe(true);
    expect(plan.mode).toBe("local_rules_no_external_ai");
  });

  it("creates a Facebook-ready local draft without publishing", () => {
    const plan = createRinovyxMarketingPlan({ ...base, channel: "facebook" });
    expect(plan.channel).toBe("facebook");
    expect(plan.executionChecklist.join(" ")).toContain("Facebook");
    expect(plan.executionChecklist.join(" ")).toContain("انتشار خودکار انجام نمی‌شود");
    expect(plan.mode).toBe("local_rules_no_external_ai");
  });

  it("reports missing product and store context and lowers readiness", () => {
    const complete = createRinovyxMarketingPlan(base);
    const incomplete = createRinovyxMarketingPlan({
      ...base, productDescription: null, businessDescription: null,
      priceMinorUnits: "invalid", currencyCode: null
    });
    expect(incomplete.readiness.score).toBeLessThan(complete.readiness.score);
    expect(incomplete.readiness.missingInputs).toContain("توضیحات دقیق محصول");
    expect(incomplete.readiness.missingInputs).toContain("قیمت معتبر محصول");
  });

  it("keeps publishing and paid advertising outside the agent plan", () => {
    const plan = createRinovyxMarketingPlan(base);
    expect(plan.safetyNotes.join(" ")).toContain("انتشار");
    expect(plan.executionChecklist.join(" ")).toContain("تأیید فروشگاه");
  });

  it("removes control characters from untrusted product text", () => {
    const plan = createRinovyxMarketingPlan({
      ...base, productName: "محصول\u0000 تست"
    });
    expect(plan.productName).toBe("محصول  تست");
  });
});
