import { describe, expect, it } from "vitest";
import { calculateRinovyxCommissionMinorUnits } from "../../src/core/rinovyx-commission-policy.js";

describe("RINOVYX commission policy", () => {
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

  it("rejects negative bases and invalid rates", () => {
    expect(() => calculateRinovyxCommissionMinorUnits(-1n, 500)).toThrow(RangeError);
    expect(() => calculateRinovyxCommissionMinorUnits(100n, -1)).toThrow(RangeError);
    expect(() => calculateRinovyxCommissionMinorUnits(100n, 10_001)).toThrow(RangeError);
    expect(() => calculateRinovyxCommissionMinorUnits(100n, 5.5)).toThrow(RangeError);
  });
});
