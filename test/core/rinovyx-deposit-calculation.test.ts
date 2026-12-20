import { describe, expect, it } from "vitest";
import { calculateRinovyxDeposit } from "../../src/core/rinovyx-deposit-calculation.js";

describe("calculateRinovyxDeposit", () => {
  it("calculates the unified 7 percent deposit without floating-point arithmetic", () => {
    expect(calculateRinovyxDeposit("10000000", 700)).toEqual({
      depositMinorUnits: "700000",
      remainingMinorUnits: "9300000",
      rateBasisPoints: 700
    });
  });

  it("rejects every rate except the V1 flat 7 percent policy", () => {
    for (const rate of [1, 400, 699, 701, 800, 1000, 1200, 9999]) {
      expect(() => calculateRinovyxDeposit("10000000", rate)).toThrow(RangeError);
    }
  });

  it("rounds half-up to the nearest currency minor unit", () => {
    expect(calculateRinovyxDeposit("5000", 700).depositMinorUnits).toBe("4");
  });

  it("rejects malformed, zero, negative and oversized prices", () => {
    for (const price of ["0", "-1", "1.5", "01", "1e6", "1".repeat(16)]) {
      expect(() => calculateRinovyxDeposit(price, 700)).toThrow(RangeError);
    }
  });

  it("rejects invalid rates and rates that would leave no seller balance", () => {
    for (const rate of [0, -1, 10_000, 10_001, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => calculateRinovyxDeposit("10000000", rate)).toThrow(RangeError);
    }
  });

  it("rejects deposits that round below one minor unit", () => {
    expect(() => calculateRinovyxDeposit("1", 700)).toThrow(RangeError);
  });
});
