import { describe, expect, it } from "vitest";
import { isRinovyxCommissionOrderEligible } from "../../src/core/rinovyx-commission-eligibility.js";

describe("RINOVYX commission order eligibility", () => {
  const valid = {
    status: "fulfilled" as const,
    campaignId: "00000000-0000-4000-8000-000000000030",
    fulfilledAt: "2026-12-12T10:00:00.000Z",
    financialSnapshotId: "00000000-0000-4000-8000-000000000040",
    calculationVersion: "ofg-02-v1",
    orderOrigin: "storefront",
    buyerReceivedAt: "2026-12-12T11:00:00.000Z"
  };

  it("accepts a fulfilled order with complete financial provenance and campaign attribution", () => {
    expect(isRinovyxCommissionOrderEligible(valid)).toBe(true);
  });

  it("accepts a seller-originated order without campaign attribution", () => {
    expect(isRinovyxCommissionOrderEligible({ ...valid, campaignId: null })).toBe(true);
  });

  it("does not require buyer receipt confirmation under V1 direct settlement", () => {
    expect(isRinovyxCommissionOrderEligible({ ...valid, buyerReceivedAt: null })).toBe(true);
    expect(isRinovyxCommissionOrderEligible({ ...valid, orderOrigin: "manual", buyerReceivedAt: null })).toBe(true);
  });

  it("does not assess unfulfilled, cancelled or draft orders", () => {
    expect(isRinovyxCommissionOrderEligible({ ...valid, status: "draft" })).toBe(false);
    expect(isRinovyxCommissionOrderEligible({ ...valid, status: "confirmed" })).toBe(false);
    expect(isRinovyxCommissionOrderEligible({ ...valid, status: "cancelled" })).toBe(false);
  });

  it("fails closed when fulfilment or financial provenance is missing", () => {
    expect(isRinovyxCommissionOrderEligible({ ...valid, fulfilledAt: null })).toBe(false);
    expect(isRinovyxCommissionOrderEligible({ ...valid, financialSnapshotId: null })).toBe(false);
    expect(isRinovyxCommissionOrderEligible({ ...valid, calculationVersion: null })).toBe(false);
  });
});
