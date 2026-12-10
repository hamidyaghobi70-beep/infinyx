import { describe, expect, it } from "vitest";
import {
  RINOVYX_OFFERS,
  RINOVYX_OFFER_CATALOG_VERSION,
  findRinovyxOfferForProductCount,
  getRinovyxOffer
} from "../../src/subscriptions/rinovyx-offer-catalog.js";

describe("RINOVYX Founder-approved offer catalog", () => {
  it("keeps the approved version and monthly Toman price schedule", () => {
    expect(RINOVYX_OFFER_CATALOG_VERSION).toBe("2026-12-10.2");
    expect(RINOVYX_OFFERS.map(({ code, minActiveProducts, maxActiveProducts, monthlyPriceToman }) => ({
      code, minActiveProducts, maxActiveProducts, monthlyPriceToman
    }))).toEqual([
      { code: "free", minActiveProducts: 0, maxActiveProducts: 3, monthlyPriceToman: "0" },
      { code: "base", minActiveProducts: 4, maxActiveProducts: 30, monthlyPriceToman: "448500" },
      { code: "professional", minActiveProducts: 31, maxActiveProducts: 100, monthlyPriceToman: "1048500" },
      { code: "commercial", minActiveProducts: 101, maxActiveProducts: 300, monthlyPriceToman: "2235000" },
      { code: "enterprise", minActiveProducts: 301, maxActiveProducts: 1000, monthlyPriceToman: null },
      { code: "special", minActiveProducts: 1001, maxActiveProducts: Number.MAX_SAFE_INTEGER, monthlyPriceToman: null }
    ]);
  });

  it("has contiguous capacity bands with no overlap or gap", () => {
    for (let index = 1; index < RINOVYX_OFFERS.length; index += 1) {
      expect(RINOVYX_OFFERS[index]!.minActiveProducts)
        .toBe(RINOVYX_OFFERS[index - 1]!.maxActiveProducts + 1);
    }
  });

  it("does not offer a free trial or enable purchasing in draft", () => {
    for (const offer of RINOVYX_OFFERS) {
      expect(offer.trialDays).toBe(0);
      expect(offer.publicationState).toBe("draft");
      expect(offer.purchasable).toBe(false);
    }
  });

  it("selects the right offer at each boundary", () => {
    expect(findRinovyxOfferForProductCount(0)?.code).toBe("free");
    expect(findRinovyxOfferForProductCount(3)?.code).toBe("free");
    expect(findRinovyxOfferForProductCount(4)?.code).toBe("base");
    expect(findRinovyxOfferForProductCount(30)?.code).toBe("base");
    expect(findRinovyxOfferForProductCount(31)?.code).toBe("professional");
    expect(findRinovyxOfferForProductCount(100)?.code).toBe("professional");
    expect(findRinovyxOfferForProductCount(101)?.code).toBe("commercial");
    expect(findRinovyxOfferForProductCount(300)?.code).toBe("commercial");
    expect(findRinovyxOfferForProductCount(301)?.code).toBe("enterprise");
    expect(findRinovyxOfferForProductCount(1000)?.code).toBe("enterprise");
    expect(findRinovyxOfferForProductCount(1001)?.code).toBe("special");
    expect(findRinovyxOfferForProductCount(Number.MAX_SAFE_INTEGER)?.code).toBe("special");
  });

  it("fails closed for invalid counts and exposes quote-only enterprise", () => {
    expect(findRinovyxOfferForProductCount(-1)).toBeNull();
    expect(findRinovyxOfferForProductCount(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
    expect(findRinovyxOfferForProductCount(1.5)).toBeNull();
    expect(getRinovyxOffer("enterprise").monthlyPriceToman).toBeNull();
    expect(getRinovyxOffer("enterprise").billingPeriod).toBe("contract");
    expect(getRinovyxOffer("special").monthlyPriceToman).toBeNull();
  });
});
