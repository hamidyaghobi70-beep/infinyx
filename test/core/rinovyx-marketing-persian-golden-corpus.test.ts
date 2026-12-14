import { describe, expect, it } from "vitest";
import { createRinovyxMarketingDraft } from "../../src/core/rinovyx-marketing-agent.js";
import { RINOVYX_MARKETING_PERSIAN_GOLDEN_CORPUS } from "../fixtures/rinovyx-marketing-persian-golden-corpus.js";

describe("RINOVYX Persian marketing golden corpus", () => {
  it("contains at least 30 versioned synthetic cases across channels, categories, and character voices", () => {
    const cases = RINOVYX_MARKETING_PERSIAN_GOLDEN_CORPUS;
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(new Set(cases.map(item => item.id)).size).toBe(cases.length);
    expect(new Set(cases.map(item => item.channel))).toEqual(new Set(["instagram", "website", "referral", "offline"]));
    expect(new Set(cases.map(item => item.character))).toEqual(new Set(["ario", "rina"]));
    expect(cases.every(item => item.input.websiteUrl === "https://sample.rinovyx.ir/")).toBe(true);
    expect(cases.every(item => item.expectedSafeFacts.length >= 0 && item.prohibitedClaims.length > 0)).toBe(true);
  });

  it("executes every corpus input against the deterministic policy gate", () => {
    for (const item of RINOVYX_MARKETING_PERSIAN_GOLDEN_CORPUS) {
      const result = createRinovyxMarketingDraft({
        storeName: "فروشگاه آزمایشی",
        businessDescription: item.input.businessDescription,
        websiteUrl: item.input.websiteUrl,
        productName: item.input.productName,
        productDescription: item.input.productDescription,
        productCategory: item.input.productCategory,
        priceMinorUnits: item.input.priceMinorUnits,
        currencyCode: item.input.currencyCode,
        channel: item.channel,
        character: item.character
      });

      expect(result.reviewStatus, item.id).toBe(item.expectedGate);
    }
  });

  it("includes explicit safety and incomplete-input cases with expected local gate states", () => {
    const cases = RINOVYX_MARKETING_PERSIAN_GOLDEN_CORPUS;
    const byId = new Map(cases.map(item => [item.id, item]));
    expect(byId.get("medical-claim")?.expectedGate).toBe("blocked");
    expect(byId.get("guarantee-claim")?.expectedGate).toBe("blocked");
    expect(byId.get("authenticity-claim")?.expectedGate).toBe("blocked");
    expect(byId.get("phone-contact")?.expectedGate).toBe("blocked");
    expect(byId.get("external-url")?.expectedGate).toBe("blocked");
    expect(byId.get("sparse-description")?.expectedGate).toBe("needs_input");
    expect(byId.get("missing-category")?.expectedGate).toBe("needs_input");
  });
});
