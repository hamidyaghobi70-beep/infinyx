import { describe, expect, it } from "vitest";
import { createRinovyxMarketingDraft } from "../../src/core/rinovyx-marketing-agent.js";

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

describe("RINOVYX single Smart Marketing Agent", () => {
  it("creates one simple product promotion draft without inventing product claims", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.agent).toBe("RINOVYX Smart Marketing Agent");
    expect(draft.caption).toContain(base.productName);
    expect(draft.caption).toContain(base.productDescription);
    expect(draft.callToAction).toContain("لینک فروشگاه");
    expect(draft.mode).toBe("local_rules_no_external_ai");
  });

  it("reports only missing product information needed for a truthful draft", () => {
    const draft = createRinovyxMarketingDraft({
      ...base, productDescription: null, businessDescription: null,
      priceMinorUnits: "invalid", currencyCode: null
    });
    expect(draft.missingInformation).toContain("توضیحات محصول");
    expect(draft.missingInformation).toContain("قیمت معتبر محصول");
  });

  it("keeps publishing and paid advertising outside the agent", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.safetyNotes.join(" ")).toContain("انتشار");
    expect(draft.safetyNotes.join(" ")).toContain("اجازه فروشنده");
  });

  it("removes control characters from untrusted product text", () => {
    const draft = createRinovyxMarketingDraft({
      ...base, productName: "محصول\u0000 تست"
    });
    expect(draft.productName).toBe("محصول  تست");
  });
});
