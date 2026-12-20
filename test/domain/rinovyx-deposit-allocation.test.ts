import { describe, expect, it } from "vitest";
import { calculateDepositAllocation, toBuyerCheckoutView } from "../../src/domain/rinovyx-deposit-allocation.js";

const valid = {
  orderTotalMinorUnits: "10000",
  commissionBasisMinorUnits: "10000",
  commissionRateBps: 1250,
  categoryId: "home_goods",
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0,
  sellerAuthorizationId: "seller-agreement-001",
  sellerAuthorizationVersion: "v1",
  commissionPolicyVersion: "category-policy-v1",
  depositTermsVersion: "buyer-deposit-terms-v1"
} as const;

describe("RINOVYX deposit allocation domain", () => {
  it("calculates seller commission as the buyer deposit and leaves the remainder seller-direct", () => {
    const result = calculateDepositAllocation(valid);
    expect(result.depositMinorUnits).toBe("1250");
    expect(result.sellerDirectBalanceMinorUnits).toBe("8750");
    expect(BigInt(result.depositMinorUnits) + BigInt(result.sellerDirectBalanceMinorUnits))
      .toBe(BigInt(result.orderTotalMinorUnits));
  });

  it("uses deterministic integer half-up rounding", () => {
    const result = calculateDepositAllocation({
      ...valid,
      orderTotalMinorUnits: "10",
      commissionBasisMinorUnits: "1",
      commissionRateBps: 5000
    });
    expect(result.depositMinorUnits).toBe("1");
    expect(result.sellerDirectBalanceMinorUnits).toBe("9");
  });

  it("rejects floating-point, signed, malformed and out-of-range amounts", () => {
    for (const amount of ["1.5", "-1", "+1", "01", "1e3", ""]) {
      expect(() => calculateDepositAllocation({ ...valid, orderTotalMinorUnits: amount }))
        .toThrow("invalid_financial_amount");
    }
    expect(() => calculateDepositAllocation({
      ...valid, orderTotalMinorUnits: "9223372036854775808"
    })).toThrow("invalid_commission_basis");
  });

  it("fails closed for missing seller authorization or policy versions", () => {
    expect(() => calculateDepositAllocation({ ...valid, sellerAuthorizationId: "" }))
      .toThrow("missing_seller_authorization");
    expect(() => calculateDepositAllocation({ ...valid, commissionPolicyVersion: "" }))
      .toThrow("missing_commission_policy_version");
  });

  it("rejects a commission that consumes the full order or exceeds the order", () => {
    expect(() => calculateDepositAllocation({ ...valid, commissionRateBps: 10000 }))
      .toThrow("invalid_deposit_amount");
    expect(() => calculateDepositAllocation({ ...valid, commissionRateBps: 10001 }))
      .toThrow("invalid_commission_rate");
  });

  it("exposes only the buyer's deposit facts and never private commission terms", () => {
    const allocation = calculateDepositAllocation(valid);
    const buyer = toBuyerCheckoutView(allocation);
    expect(buyer).toEqual({
      orderTotalMinorUnits: "10000",
      depositMinorUnits: "1250",
      sellerDirectBalanceMinorUnits: "8750",
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      depositLabel: "بیعانه"
    });
    expect(JSON.stringify(buyer)).not.toContain("commission");
    expect(JSON.stringify(buyer)).not.toContain("sellerAuthorization");
    expect(JSON.stringify(buyer)).not.toContain("commissionPolicyVersion");
  });

  it("rejects currency and basis inconsistencies", () => {
    expect(() => calculateDepositAllocation({ ...valid, currencyCode: "irr" }))
      .toThrow("invalid_currency");
    expect(() => calculateDepositAllocation({
      ...valid, commissionBasisMinorUnits: "10001"
    })).toThrow("invalid_commission_basis");
  });
});
