import { describe, expect, it } from "vitest";
import {
  calculateRinovyxCommissionMinorUnits,
  DEFAULT_RINOVYX_COMMISSION_RATE_BPS
} from "../../src/core/rinovyx-commission-policy.js";

describe("RINOVYX commission policy", () => {
  it("uses a 5% default rate", () => {
    expect(DEFAULT_RINOVYX_COMMISSION_RATE_BPS).toBe(500);
  });

  it("calculates 5% from an eligible net merchandise amount in minor units", () => {
    expect(calculateRinovyxCommissionMinorUnits(1_000_000n)).toBe(50_000n);
  });

  it("supports a contract-specific flat rate without introducing tiers", () => {
    expect(calculateRinovyxCommissionMinorUnits(1_000_000n, 750)).toBe(75_000n);
  });

  it("rounds half-up once to the nearest minor unit", () => {
    expect(calculateRinovyxCommissionMinorUnits(1n, 5_000)).toBe(1n);
    expect(calculateRinovyxCommissionMinorUnits(1n, 4_999)).toBe(0n);
  });

  it("rejects negative bases and invalid rates", () => {
    expect(() => calculateRinovyxCommissionMinorUnits(-1n)).toThrow(RangeError);
    expect(() => calculateRinovyxCommissionMinorUnits(100n, -1)).toThrow(RangeError);
    expect(() => calculateRinovyxCommissionMinorUnits(100n, 10_001)).toThrow(RangeError);
    expect(() => calculateRinovyxCommissionMinorUnits(100n, 5.5)).toThrow(RangeError);
  });
});
