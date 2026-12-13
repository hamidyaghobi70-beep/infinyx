import { describe, expect, it } from "vitest";
import { createRinovyxMarketingDraft } from "../../src/core/rinovyx-marketing-agent.js";

const base = {
  storeName: "فروشگاه نمونه",
  businessDescription: "فروش محصولات مراقبت از پوست",
  websiteUrl: "https://shop.rinovyx.ir/store",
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

  it("routes interested customers only to the RINOVYX-mediated storefront", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.callToAction).toContain("https://shop.rinovyx.ir/store");
    expect(draft.callToAction).toContain("خرید امن");
    expect(draft.callToAction).not.toContain("تماس بگیرید");
    expect(draft.callToAction).not.toContain("لینک را در اختیارتان قرار دهد");
    expect(draft.destinationUrl).toBe("https://shop.rinovyx.ir/store");
  });

  it("rejects seller-controlled, insecure and credential-bearing destinations", () => {
    for (const websiteUrl of [
      "https://seller.example/store",
      "http://shop.rinovyx.ir/store",
      "https://shop.rinovyx.ir.attacker.example/store",
      "https://user:pass@shop.rinovyx.ir/store",
      "javascript:alert(1)"
    ]) {
      const draft = createRinovyxMarketingDraft({ ...base, websiteUrl });
      expect(draft.destinationUrl).toBeNull();
      expect(draft.missingInformation).toContain("پیوند رسمی فروشگاه در RINOVYX");
      expect(draft.callToAction).toContain("پیوند رسمی فروشگاه در RINOVYX");
    }
  });

  it("reports missing or invalid product information instead of inventing it", () => {
    const draft = createRinovyxMarketingDraft({
      ...base, productDescription: null, businessDescription: null,
      priceMinorUnits: "invalid", currencyCode: null, websiteUrl: null
    });
    expect(draft.missingInformation).toContain("توضیحات محصول");
    expect(draft.missingInformation).toContain("قیمت معتبر محصول");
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
