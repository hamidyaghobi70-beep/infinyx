import { describe, expect, it } from "vitest";
import { allocateRinovyxCategoryCommissionMinorUnits, calculateRinovyxCommissionMinorUnits, calculateRinovyxV1CommissionMinorUnits, RINOVYX_V1_COMMISSION_RATE_BPS } from "../../src/core/rinovyx-commission-policy.js";

describe("RINOVYX commission policy", () => {
  it("pins all current and future V1 categories to exactly 7 percent", () => {
    expect(RINOVYX_V1_COMMISSION_RATE_BPS).toBe(700);
    expect(calculateRinovyxV1CommissionMinorUnits(1_000_000n)).toBe(70_000n);
  });

  it("requires the caller to supply the approved rate explicitly", () => {
    expect(calculateRinovyxCommissionMinorUnits(1_000_000n, 500)).toBe(50_000n);
    expect(() => calculateRinovyxCommissionMinorUnits(1_000_000n, undefined as unknown as number)).toThrow(RangeError);
  });

  it("supports a contract-specific flat rate without introducing tiers", () => {
    expect(calculateRinovyxCommissionMinorUnits(1_000_000n, 750)).toBe(75_000n);
  });

  it("rounds half-up once to the nearest minor unit", () => {
    expect(calculateRinovyxCommissionMinorUnits(1n, 5_000)).toBe(1n);
    expect(calculateRinovyxCommissionMinorUnits(1n, 4_999)).toBe(0n);
  });


  it("allocates mixed category rates with one order-level half-up rounding", () => {
    const result = allocateRinovyxCategoryCommissionMinorUnits([
      { itemId: "item-b", commissionBasisMinorUnits: 1n, rateBps: 5_000 },
      { itemId: "item-a", commissionBasisMinorUnits: 1n, rateBps: 5_000 }
    ]);
    expect(result.commissionBasisMinorUnits).toBe(2n);
    expect(result.commissionMinorUnits).toBe(1n);
    expect(result.items.reduce((total, item) => total + item.commissionMinorUnits, 0n)).toBe(1n);
    expect(result.items.find(item => item.itemId === "item-a")?.commissionMinorUnits).toBe(1n);
    expect(result.items.find(item => item.itemId === "item-b")?.commissionMinorUnits).toBe(0n);
  });

  it("preserves exact category numerators and deterministic largest-remainder allocation", () => {
    const result = allocateRinovyxCategoryCommissionMinorUnits([
      { itemId: "z", commissionBasisMinorUnits: 101n, rateBps: 1_000 },
      { itemId: "a", commissionBasisMinorUnits: 101n, rateBps: 2_000 }
    ]);
    expect(result.commissionMinorUnits).toBe(30n);
    expect(result.items.map(item => item.commissionNumerator)).toEqual([101_000n, 202_000n]);
    expect(result.items.reduce((total, item) => total + item.commissionMinorUnits, 0n)).toBe(30n);
  });

  it("rejects duplicate or invalid category items", () => {
    expect(() => allocateRinovyxCategoryCommissionMinorUnits([])).toThrow(RangeError);
    expect(() => allocateRinovyxCategoryCommissionMinorUnits([
      { itemId: "same", commissionBasisMinorUnits: 1n, rateBps: 100 },
      { itemId: "same", commissionBasisMinorUnits: 2n, rateBps: 100 }
    ])).toThrow(RangeError);
  });

  it("rejects negative bases and invalid rates", () => {
    expect(() => calculateRinovyxCommissionMinorUnits(-1n, 500)).toThrow(RangeError);
    expect(() => calculateRinovyxCommissionMinorUnits(100n, -1)).toThrow(RangeError);
    expect(() => calculateRinovyxCommissionMinorUnits(100n, 10_001)).toThrow(RangeError);
    expect(() => calculateRinovyxCommissionMinorUnits(100n, 5.5)).toThrow(RangeError);
  });
});
