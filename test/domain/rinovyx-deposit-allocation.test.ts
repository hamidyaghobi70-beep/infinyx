import { describe, expect, it } from "vitest";
import { calculateDepositAllocation, toBuyerCheckoutView } from "../../src/domain/rinovyx-deposit-allocation.js";

const valid = {
  orderTotalMinorUnits: "10000",
  categoryAllocations: [{
    categoryId: "home_goods",
    commissionBasisMinorUnits: "10000",
    commissionRateBps: 1250
  }],
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0,
  sellerAuthorizationId: "seller-agreement-001",
  sellerAuthorizationVersion: "v1",
  commissionPolicyVersion: "category-policy-v1",
  depositTermsVersion: "buyer-deposit-terms-v1"
} as const;

describe("RINOVYX deposit allocation domain", () => {
  it("calculates a single-category deposit and seller-direct remainder", () => {
    const result = calculateDepositAllocation(valid);
    expect(result.depositMinorUnits).toBe("1250");
    expect(result.sellerDirectBalanceMinorUnits).toBe("8750");
    expect(result.categoryAllocations).toEqual([{
      categoryId: "home_goods",
      commissionBasisMinorUnits: "10000",
      commissionRateBps: 1250,
      commissionMinorUnits: "1250"
    }]);
    expect(BigInt(result.depositMinorUnits) + BigInt(result.sellerDirectBalanceMinorUnits))
      .toBe(BigInt(result.orderTotalMinorUnits));
  });

  it("supports multiple categories and rounds each category independently", () => {
    const result = calculateDepositAllocation({
      ...valid,
      orderTotalMinorUnits: "20000",
      categoryAllocations: [
        { categoryId: "home_goods", commissionBasisMinorUnits: "10000", commissionRateBps: 1000 },
        { categoryId: "apparel", commissionBasisMinorUnits: "10000", commissionRateBps: 1500 }
      ]
    });
    expect(result.depositMinorUnits).toBe("2500");
    expect(result.sellerDirectBalanceMinorUnits).toBe("17500");
    expect(result.categoryAllocations.map(item => item.commissionMinorUnits)).toEqual(["1000", "1500"]);
  });

  it("keeps the approved commission basis independent from buyer discounts", () => {
    const result = calculateDepositAllocation({
      ...valid,
      orderTotalMinorUnits: "9000",
      categoryAllocations: [{
        categoryId: "home_goods",
        commissionBasisMinorUnits: "10000",
        commissionRateBps: 500
      }]
    });
    expect(result.depositMinorUnits).toBe("500");
    expect(result.sellerDirectBalanceMinorUnits).toBe("8500");
  });

  it("uses deterministic integer half-up rounding per category", () => {
    const result = calculateDepositAllocation({
      ...valid,
      orderTotalMinorUnits: "10",
      categoryAllocations: [{
        categoryId: "home_goods",
        commissionBasisMinorUnits: "1",
        commissionRateBps: 5000
      }]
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
    })).toThrow("invalid_order_total");
  });

  it("fails closed for missing seller authorization or policy versions", () => {
    expect(() => calculateDepositAllocation({ ...valid, sellerAuthorizationId: "" }))
      .toThrow("missing_seller_authorization");
    expect(() => calculateDepositAllocation({ ...valid, commissionPolicyVersion: "" }))
      .toThrow("missing_commission_policy_version");
  });

  it("rejects duplicate categories, missing categories and invalid rates", () => {
    expect(() => calculateDepositAllocation({
      ...valid,
      categoryAllocations: [
        { categoryId: "home_goods", commissionBasisMinorUnits: "5000", commissionRateBps: 1000 },
        { categoryId: "home_goods", commissionBasisMinorUnits: "5000", commissionRateBps: 1000 }
      ]
    })).toThrow("invalid_or_duplicate_category_id");
    expect(() => calculateDepositAllocation({ ...valid, categoryAllocations: [] }))
      .toThrow("invalid_category_allocations");
    expect(() => calculateDepositAllocation({
      ...valid,
      categoryAllocations: [{ ...valid.categoryAllocations[0], commissionRateBps: 10001 }]
    })).toThrow("invalid_commission_rate");
  });

  it("rejects a deposit that consumes the full order", () => {
    expect(() => calculateDepositAllocation({
      ...valid,
      categoryAllocations: [{
        categoryId: "home_goods",
        commissionBasisMinorUnits: "10000",
        commissionRateBps: 10000
      }]
    })).toThrow("invalid_deposit_amount");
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
});
