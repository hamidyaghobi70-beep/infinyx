import { describe, expect, it } from "vitest";
import {
  assertFeatureEntitled,
  evaluateFeatureEntitlement,
  FeatureNotEntitledError,
  type RinovyxEntitlementSnapshot
} from "../../src/subscriptions/entitlements.js";

const NOW = new Date("2026-12-09T12:00:00.000Z");

function activeSnapshot(
  overrides: Partial<RinovyxEntitlementSnapshot> = {}
): RinovyxEntitlementSnapshot {
  return {
    storeId: "store-1",
    planCode: "basic",
    planVersionId: "basic-v1",
    entitlementSetVersionId: "entitlements-v1",
    subscriptionStatus: "active",
    effectiveFrom: "2026-12-01T00:00:00.000Z",
    effectiveUntil: null,
    features: ["products.manage", "leads.manage"],
    ...overrides
  };
}

describe("RINOVYX entitlement evaluation", () => {
  it("allows a feature only when an active trusted snapshot belongs to the authenticated store", () => {
    expect(evaluateFeatureEntitlement(activeSnapshot(), "store-1", "products.manage", NOW)).toEqual({
      allowed: true
    });
  });

  it("denies when there is no subscription or the subscription is inactive", () => {
    expect(evaluateFeatureEntitlement(null, "store-1", "products.manage", NOW)).toEqual({
      allowed: false,
      reason: "no_subscription"
    });

    expect(evaluateFeatureEntitlement(
      activeSnapshot({ subscriptionStatus: "inactive" }),
      "store-1",
      "products.manage",
      NOW
    )).toEqual({
      allowed: false,
      reason: "subscription_inactive"
    });
  });

  it("fails closed when the entitlement set is missing", () => {
    expect(evaluateFeatureEntitlement(
      activeSnapshot({ entitlementSetVersionId: null }),
      "store-1",
      "products.manage",
      NOW
    )).toEqual({
      allowed: false,
      reason: "entitlement_set_missing"
    });
  });

  it("denies a snapshot belonging to another authenticated store", () => {
    expect(evaluateFeatureEntitlement(
      activeSnapshot({ storeId: "store-2" }),
      "store-1",
      "products.manage",
      NOW
    )).toEqual({
      allowed: false,
      reason: "tenant_mismatch"
    });
  });

  it("denies features that are not in the effective snapshot", () => {
    expect(evaluateFeatureEntitlement(activeSnapshot(), "store-1", "orders.manage", NOW)).toEqual({
      allowed: false,
      reason: "feature_not_included"
    });
  });

  it("denies unknown feature keys instead of accepting arbitrary strings", () => {
    expect(evaluateFeatureEntitlement(activeSnapshot(), "store-1", "admin.superuser", NOW)).toEqual({
      allowed: false,
      reason: "unknown_feature"
    });
  });

  it("enforces the effective time window", () => {
    const futureSnapshot = activeSnapshot({
      effectiveFrom: "2026-12-10T00:00:00.000Z",
      effectiveUntil: "2027-01-01T00:00:00.000Z"
    });

    expect(evaluateFeatureEntitlement(futureSnapshot, "store-1", "products.manage", NOW)).toEqual({
      allowed: false,
      reason: "not_yet_effective"
    });

    expect(evaluateFeatureEntitlement(
      activeSnapshot({ effectiveUntil: "2026-12-09T12:00:00.000Z" }),
      "store-1",
      "products.manage",
      NOW
    )).toEqual({
      allowed: false,
      reason: "expired"
    });
  });

  it("fails closed for malformed snapshot dates and identifiers", () => {
    expect(evaluateFeatureEntitlement(
      activeSnapshot({ effectiveFrom: "not-a-date" }),
      "store-1",
      "products.manage",
      NOW
    )).toEqual({
      allowed: false,
      reason: "invalid_snapshot"
    });

    expect(evaluateFeatureEntitlement(
      activeSnapshot({ storeId: " " }),
      "store-1",
      "products.manage",
      NOW
    )).toEqual({
      allowed: false,
      reason: "invalid_snapshot"
    });

    expect(evaluateFeatureEntitlement(
      activeSnapshot(),
      " ",
      "products.manage",
      NOW
    )).toEqual({
      allowed: false,
      reason: "invalid_snapshot"
    });
  });

  it("fails closed when the stored feature snapshot is malformed or contains unknown keys", () => {
    expect(evaluateFeatureEntitlement(
      activeSnapshot({ features: null as unknown as readonly string[] }),
      "store-1",
      "products.manage",
      NOW
    )).toEqual({
      allowed: false,
      reason: "invalid_snapshot"
    });

    expect(evaluateFeatureEntitlement(
      activeSnapshot({ features: ["products.manage", "admin.superuser"] }),
      "store-1",
      "products.manage",
      NOW
    )).toEqual({
      allowed: false,
      reason: "invalid_snapshot"
    });
  });

  it("throws a typed denial when a protected operation requires a missing feature", () => {
    expect(() => assertFeatureEntitled(activeSnapshot(), "store-1", "orders.manage", NOW))
      .toThrow(FeatureNotEntitledError);
  });
});
