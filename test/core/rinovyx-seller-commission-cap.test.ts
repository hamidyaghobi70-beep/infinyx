import { describe, expect, it } from "vitest";
import {
  evaluateRinovyxSellerCommissionCap,
  RINOVYX_SELLER_COMMISSION_CAP_IRR,
  RINOVYX_SELLER_COMMISSION_CAP_TOMAN
} from "../../src/core/rinovyx-seller-commission-cap.js";

const base = {
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0
} as const;

describe("RINOVYX seller commission cap", () => {
  it("defines a 2,000,000-toman cap as 20,000,000 IRR", () => {
    expect(RINOVYX_SELLER_COMMISSION_CAP_TOMAN).toBe(2_000_000n);
    expect(RINOVYX_SELLER_COMMISSION_CAP_IRR).toBe(20_000_000n);
  });

  it("allows acceptance while projected outstanding remains below the cap", () => {
    expect(evaluateRinovyxSellerCommissionCap({
      ...base,
      outstandingMinorUnits: 19_000_000n,
      proposedCommissionMinorUnits: 500_000n
    })).toEqual({
      allowed: true,
      projectedOutstandingMinorUnits: 19_500_000n,
      suspendAfterAcceptance: false,
      remainingCapacityMinorUnits: 500_000n
    });
  });

  it("allows the order that reaches the exact cap and signals suspension after commit", () => {
    expect(evaluateRinovyxSellerCommissionCap({
      ...base,
      outstandingMinorUnits: 19_500_000n,
      proposedCommissionMinorUnits: 500_000n
    })).toEqual({
      allowed: true,
      projectedOutstandingMinorUnits: 20_000_000n,
      suspendAfterAcceptance: true,
      remainingCapacityMinorUnits: 0n
    });
  });

  it("rejects only the order that would exceed the cap without suspending below-cap balance", () => {
    expect(evaluateRinovyxSellerCommissionCap({
      ...base,
      outstandingMinorUnits: 19_500_000n,
      proposedCommissionMinorUnits: 500_001n
    })).toEqual({
      allowed: false,
      reason: "commission_would_exceed_cap",
      suspendSeller: false,
      projectedOutstandingMinorUnits: 20_000_001n,
      remainingCapacityMinorUnits: 500_000n
    });
  });

  it("blocks every new acceptance once outstanding commission has reached the cap", () => {
    expect(evaluateRinovyxSellerCommissionCap({
      ...base,
      outstandingMinorUnits: 20_000_000n,
      proposedCommissionMinorUnits: 1n
    })).toEqual({
      allowed: false,
      reason: "commission_cap_reached",
      suspendSeller: true,
      projectedOutstandingMinorUnits: 20_000_001n,
      remainingCapacityMinorUnits: 0n
    });
  });

  it("keeps a seller suspended when a legacy balance is already above the cap", () => {
    const result = evaluateRinovyxSellerCommissionCap({
      ...base,
      outstandingMinorUnits: 20_000_001n,
      proposedCommissionMinorUnits: 0n
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("commission_cap_reached");
    expect(result.suspendSeller).toBe(true);
  });

  it("fails closed for currencies whose cap conversion is not approved", () => {
    expect(evaluateRinovyxSellerCommissionCap({
      outstandingMinorUnits: 1n,
      proposedCommissionMinorUnits: 1n,
      currencyCode: "USD",
      currencyMinorUnitExponent: 2
    })).toMatchObject({
      allowed: false,
      reason: "unsupported_cap_currency",
      suspendSeller: false
    });
  });

  it("rejects negative monetary values", () => {
    expect(() => evaluateRinovyxSellerCommissionCap({
      ...base,
      outstandingMinorUnits: -1n,
      proposedCommissionMinorUnits: 1n
    })).toThrow(RangeError);
    expect(() => evaluateRinovyxSellerCommissionCap({
      ...base,
      outstandingMinorUnits: 1n,
      proposedCommissionMinorUnits: -1n
    })).toThrow(RangeError);
  });
});
