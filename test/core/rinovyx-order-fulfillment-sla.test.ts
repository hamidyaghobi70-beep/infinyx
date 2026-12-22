import { describe, expect, it } from "vitest";
import {
  calculateRinovyxFulfillmentDeadline,
  isRinovyxFulfillmentOverdue,
  RINOVYX_MAX_FULFILLMENT_HOURS
} from "../../src/core/rinovyx-order-fulfillment-sla.js";

describe("RINOVYX seller fulfilment deadline", () => {
  it("uses 72 hours from seller acceptance, not from initial buyer intent", () => {
    const depositVerifiedAt = "2026-12-20T09:30:00.000Z";
    expect(RINOVYX_MAX_FULFILLMENT_HOURS).toBe(72);
    expect(calculateRinovyxFulfillmentDeadline(depositVerifiedAt).toISOString())
      .toBe("2026-12-23T09:30:00.000Z");
  });

  it("does not mark an order overdue at or before the deadline", () => {
    const depositVerifiedAt = "2026-12-20T09:30:00.000Z";
    expect(isRinovyxFulfillmentOverdue(depositVerifiedAt, "2026-12-23T09:30:00.000Z")).toBe(false);
    expect(isRinovyxFulfillmentOverdue(depositVerifiedAt, "2026-12-23T09:29:59.999Z")).toBe(false);
    expect(isRinovyxFulfillmentOverdue(depositVerifiedAt, "2026-12-23T09:30:00.001Z")).toBe(true);
  });

  it("rejects invalid timestamps", () => {
    expect(() => calculateRinovyxFulfillmentDeadline("not-a-date")).toThrow(RangeError);
    expect(() => isRinovyxFulfillmentOverdue("2026-12-20", "invalid")).toThrow(RangeError);
  });
});
