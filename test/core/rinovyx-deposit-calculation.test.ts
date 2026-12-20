import { describe, expect, it } from "vitest";
import { calculateRinovyxDeposit } from "../../src/core/rinovyx-deposit-calculation.js";

describe("calculateRinovyxDeposit", () => {
  it("calculates an 8 percent deposit without floating-point arithmetic", () => {
    expect(calculateRinovyxDeposit("10000000", 800)).toEqual({
      depositMinorUnits: "800000",
      remainingMinorUnits: "9200000",
      rateBasisPoints: 800
    });
  });

  it("supports category/product rates such as 10 and 12 percent", () => {
    expect(calculateRinovyxDeposit("10000000", 1000).depositMinorUnits).toBe("1000000");
    expect(calculateRinovyxDeposit("10000000", 1200).depositMinorUnits).toBe("1200000");
  });

  it("rounds half-up to the nearest currency minor unit", () => {
    expect(calculateRinovyxDeposit("3", 5000).depositMinorUnits).toBe("2");
    expect(calculateRinovyxDeposit("1", 5000).depositMinorUnits).toBe("1");
  });

  it("rejects malformed, zero, negative and oversized prices", () => {
    for (const price of ["0", "-1", "1.5", "01", "1e6", "1".repeat(16)]) {
      expect(() => calculateRinovyxDeposit(price, 800)).toThrow(RangeError);
    }
  });

  it("rejects invalid rates and rates that would leave no seller balance", () => {
    for (const rate of [0, -1, 10_000, 10_001, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => calculateRinovyxDeposit("10000000", rate)).toThrow(RangeError);
    }
  });

  it("rejects deposits that round below one minor unit", () => {
    expect(() => calculateRinovyxDeposit("1", 1)).toThrow(RangeError);
  });
});
