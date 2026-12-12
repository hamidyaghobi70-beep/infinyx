import { describe, expect, it } from "vitest";
import { createRinovyxMarketingDraft } from "../../src/core/rinovyx-marketing-agent.js";

const base = {
  storeName: "فروشگاه نمونه",
  businessDescription: "فروش محصولات مراقبت از پوست",
  websiteUrl: "https://example.test/store",
  productName: "کرم مرطوب‌کننده",
  productDescription: "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه.",
  priceMinorUnits: "1250000",
  currencyCode: "IRR",
  channel: "instagram" as const
};

describe("RINOVYX single Smart Marketing Agent", () => {
  it("creates three distinct local promotional drafts without inventing product claims", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.agent).toBe("RINOVYX Smart Marketing Agent");
    expect(draft.caption).toContain(base.productName);
    expect(draft.caption).toContain(base.productDescription);
    expect(draft.variants).toHaveLength(3);
    expect(new Set(draft.variants).size).toBe(3);
    expect(draft.variants.every(text => text.includes(base.productDescription))).toBe(true);
    expect(draft.variants.some(text => text.includes(base.businessDescription))).toBe(true);
    expect(draft.mode).toBe("local_rules_no_external_ai");
  });

  it("routes interested customers to the store instead of inviting private messages", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.callToAction).toContain("https://example.test/store");
    expect(draft.callToAction).not.toContain("پیام بدهید");
    expect(draft.destinationUrl).toBe("https://example.test/store");
  });

  it("reports missing or invalid information instead of inventing it", () => {
    const draft = createRinovyxMarketingDraft({
      ...base, productDescription: null, businessDescription: null,
      priceMinorUnits: "invalid", currencyCode: null, websiteUrl: "javascript:alert(1)"
    });
    expect(draft.missingInformation).toContain("توضیحات محصول");
    expect(draft.missingInformation).toContain("قیمت معتبر محصول");
    expect(draft.missingInformation).toContain("لینک معتبر فروشگاه");
    expect(draft.destinationUrl).toBeNull();
    expect(draft.variants.join(" ")).not.toContain("تخفیف ویژه");
  });

  it("keeps publishing and paid advertising outside the agent", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.safetyNotes.join(" ")).toContain("انتشار");
    expect(draft.safetyNotes.join(" ")).toContain("اجازه صریح فروشنده");
    expect(draft.safetyNotes.join(" ")).toContain("هزینه‌ای");
  });

  it("removes control characters from untrusted product text", () => {
    const draft = createRinovyxMarketingDraft({
      ...base, productName: "محصول\u0000 تست"
    });
    expect(draft.productName).toBe("محصول تست");
  });
});
