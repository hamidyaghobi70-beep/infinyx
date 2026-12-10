import { describe, expect, it } from "vitest";
import {
  canReactivateRinovyxMerchant,
  getRinovyxSettlementCutoff,
  getRinovyxMinimumSuspensionUntil,
  getRinovyxNextSettlementDate,
  getRinovyxSettlementDate,
  RINOVYX_MINIMUM_SUSPENSION_MS,
  RINOVYX_SETTLEMENT_TIME_ZONE
} from "../../src/core/rinovyx-daily-settlement-policy.js";

describe("RINOVYX daily settlement policy", () => {
  it("uses the Tehran calendar date rather than the host timezone", () => {
    expect(RINOVYX_SETTLEMENT_TIME_ZONE).toBe("Asia/Tehran");
    expect(getRinovyxSettlementDate(new Date("2026-12-05T20:45:00.000Z"))).toBe("2026-12-06");
  });

  it("groups all events in the same Tehran calendar day", () => {
    expect(getRinovyxSettlementDate(new Date("2026-12-06T08:00:00.000Z"))).toBe("2026-12-06");
    expect(getRinovyxSettlementDate(new Date("2026-12-06T20:29:59.999Z"))).toBe("2026-12-06");
  });

  it("moves to the next calendar date without hard-coding a UTC offset", () => {
    expect(getRinovyxNextSettlementDate(new Date("2026-12-06T20:29:59.999Z"))).toBe("2026-12-07");
  });

  it("calculates a 24-hour policy interval without enforcing a suspension", () => {
    const cutoff = new Date("2026-12-06T20:30:00.000Z");
    expect(getRinovyxMinimumSuspensionUntil(cutoff).toISOString())
      .toBe("2026-12-07T20:30:00.000Z");
    expect(RINOVYX_MINIMUM_SUSPENSION_MS).toBe(86_400_000);
  });

  it("requires both the full suspension period and verified payment before reactivation", () => {
    const minimumSuspensionUntil = new Date("2026-12-07T20:30:00.000Z");
    expect(canReactivateRinovyxMerchant({
      now: new Date("2026-12-07T20:29:59.999Z"),
      minimumSuspensionUntil,
      allUndisputedStatementsVerifiedPaid: true
    })).toBe(false);
    expect(canReactivateRinovyxMerchant({
      now: new Date("2026-12-07T20:30:00.000Z"),
      minimumSuspensionUntil,
      allUndisputedStatementsVerifiedPaid: false
    })).toBe(false);
    expect(canReactivateRinovyxMerchant({
      now: new Date("2026-12-07T20:30:00.000Z"),
      minimumSuspensionUntil,
      allUndisputedStatementsVerifiedPaid: true
    })).toBe(true);
  });

  it("resolves the next Tehran midnight as the settlement cutoff", () => {
    expect(getRinovyxSettlementCutoff("2026-12-06").toISOString())
      .toBe("2026-12-06T20:30:00.000Z");
  });

  it("rejects invalid settlement dates when resolving a cutoff", () => {
    expect(() => getRinovyxSettlementCutoff("2026-02-30")).toThrow(TypeError);
  });

  it("rejects invalid timestamps", () => {
    expect(() => getRinovyxSettlementDate(new Date("invalid"))).toThrow(TypeError);
    expect(() => getRinovyxMinimumSuspensionUntil(new Date("invalid"))).toThrow(TypeError);
  });
});
