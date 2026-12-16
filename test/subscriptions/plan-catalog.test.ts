import { describe, expect, it } from "vitest";
import {
  assertPlanPurchasable,
  evaluatePlanAvailability,
  getRinovyxPlan,
  isRinovyxPlanCode,
  listRinovyxPlans,
  PlanNotPurchasableError,
  type RinovyxPlanCatalogEntry
} from "../../src/subscriptions/plan-catalog.js";

describe("RINOVYX plan catalog", () => {
  it("defines the six Founder-approved plan identities without inventing commercial terms", () => {
    expect(listRinovyxPlans().map((plan) => plan.code)).toEqual([
      "free",
      "base",
      "professional",
      "commercial",
      "enterprise",
      "special"
    ]);

    expect(listRinovyxPlans().map((plan) => plan.displayNameFa)).toEqual([
      "رایگان",
      "پایه",
      "حرفه‌ای",
      "تجاری",
      "سازمانی",
      "ویژه"
    ]);

    for (const plan of listRinovyxPlans()) {
      expect(plan.publicationState).toBe("draft");
      expect(plan.priceVersionId).toBeNull();
      expect(plan.entitlementSetVersionId).toBeNull();
    }
  });

  it("recognizes only the six stable plan codes", () => {
    expect(isRinovyxPlanCode("free")).toBe(true);
    expect(isRinovyxPlanCode("enterprise")).toBe(true);
    expect(isRinovyxPlanCode("basic")).toBe(false);
  });

  it("does not allow draft plans to be purchased", () => {
    const plan = getRinovyxPlan("free");

    expect(evaluatePlanAvailability(plan, new Date("2026-12-09T12:00:00Z"))).toEqual({
      purchasable: false,
      reason: "draft"
    });

    expect(() => assertPlanPurchasable(plan, new Date("2026-12-09T12:00:00Z")))
      .toThrow(PlanNotPurchasableError);
  });

  it("requires published price and entitlement versions before sale", () => {
    const missingPrice: RinovyxPlanCatalogEntry = {
      ...getRinovyxPlan("professional"),
      publicationState: "published",
      entitlementSetVersionId: "entitlements-v1",
      effectiveFrom: "2026-01-01T00:00:00.000Z"
    };

    expect(evaluatePlanAvailability(missingPrice, new Date("2026-12-09T12:00:00Z"))).toEqual({
      purchasable: false,
      reason: "price_not_configured"
    });

    const missingEntitlements: RinovyxPlanCatalogEntry = {
      ...missingPrice,
      priceVersionId: "price-v1",
      entitlementSetVersionId: null
    };

    expect(evaluatePlanAvailability(missingEntitlements, new Date("2026-12-09T12:00:00Z"))).toEqual({
      purchasable: false,
      reason: "entitlements_not_configured"
    });
  });

  it("enforces the effective time window for a fully configured plan", () => {
    const plan: RinovyxPlanCatalogEntry = {
      ...getRinovyxPlan("commercial"),
      publicationState: "published",
      priceVersionId: "price-v1",
      entitlementSetVersionId: "entitlements-v1",
      effectiveFrom: "2026-12-01T00:00:00.000Z",
      effectiveUntil: "2027-01-01T00:00:00.000Z"
    };

    expect(evaluatePlanAvailability(plan, new Date("2026-12-09T12:00:00Z"))).toEqual({
      purchasable: true
    });
    expect(evaluatePlanAvailability(plan, new Date("2026-11-30T23:59:59Z"))).toEqual({
      purchasable: false,
      reason: "not_yet_effective"
    });
    expect(evaluatePlanAvailability(plan, new Date("2027-01-01T00:00:00Z"))).toEqual({
      purchasable: false,
      reason: "expired"
    });
  });

  it("fails closed for malformed effective windows", () => {
    const plan: RinovyxPlanCatalogEntry = {
      ...getRinovyxPlan("enterprise"),
      publicationState: "published",
      priceVersionId: "price-v1",
      entitlementSetVersionId: "entitlements-v1",
      effectiveFrom: "not-a-date"
    };

    expect(evaluatePlanAvailability(plan, new Date("2026-12-09T12:00:00Z"))).toEqual({
      purchasable: false,
      reason: "invalid_effective_window"
    });
  });
});
