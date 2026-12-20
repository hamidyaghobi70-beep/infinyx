import { describe, expect, it } from "vitest";
import {
  createRinovyxDeliveryNoticeWindow,
  decideRinovyxDeliveryBuyerResponse,
  recordRinovyxLateDeliveryObjection,
  resolveRinovyxDeliveryObjection,
  RINOVYX_BUYER_DELIVERY_RESPONSE_WINDOW_MS
} from "../../src/core/rinovyx-delivery-confirmation-policy.js";

describe("RINOVYX two-hour delivery confirmation policy", () => {
  const noticedAt = new Date("2026-12-20T10:00:00.000Z");
  const window = createRinovyxDeliveryNoticeWindow(noticedAt);

  it("calculates exactly two elapsed hours from the server notice timestamp", () => {
    expect(window.noticedAtEpochMs).toBe(noticedAt.getTime());
    expect(new Date(window.deadlineAtEpochMs)EpochMs).toBe(new Date("2026-12-20T12:00:00.000Z").getTime());
    expect(new Date(window.deadlineAtEpochMs)EpochMs - window.noticedAtEpochMs)
      .toBe(RINOVYX_BUYER_DELIVERY_RESPONSE_WINDOW_MS);
  });

  it("returns primitive timestamp snapshots that cannot be mutated through Date methods", () => {
    const source = new Date(noticedAt);
    const result = createRinovyxDeliveryNoticeWindow(source);
    source.setUTCFullYear(2030);
    expect(result.noticedAtEpochMs).toBe(new Date("2026-12-20T10:00:00.000Z").getTime());
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("accepts buyer confirmation strictly before the deadline", () => {
    expect(decideRinovyxDeliveryBuyerResponse({
      state: "awaiting_buyer", action: "confirm_receipt",
      now: new Date("2026-12-20T11:59:59.999Z"), deadlineAt: new Date(new Date(window.deadlineAtEpochMs)EpochMs)
    })).toEqual({ kind: "buyer_confirmed", nextState: "buyer_confirmed" });
  });

  it("places a financial hold for an objection submitted before the deadline", () => {
    expect(decideRinovyxDeliveryBuyerResponse({
      state: "awaiting_buyer", action: "object_delivery",
      now: new Date("2026-12-20T11:59:59.999Z"), deadlineAt: new Date(window.deadlineAtEpochMs)
    })).toEqual({ kind: "objection_open", nextState: "objection_open", financialHold: true });
  });

  it("closes the operational response window at the exact deadline", () => {
    expect(decideRinovyxDeliveryBuyerResponse({
      state: "awaiting_buyer", action: "object_delivery",
      now: new Date(window.deadlineAtEpochMs), deadlineAt: new Date(window.deadlineAtEpochMs)
    })).toEqual({ kind: "window_closed", nextState: "auto_confirmed" });
  });

  it("preserves late objections as a separate held state", () => {
    expect(recordRinovyxLateDeliveryObjection({
      state: "auto_confirmed",
      now: new Date("2026-12-20T12:05:00.000Z"),
      deadlineAt: new Date(window.deadlineAtEpochMs)
    })).toEqual({ kind: "late_objection", nextState: "late_objection", financialHold: true });
  });

  it("allows resolution only from an objection state", () => {
    expect(resolveRinovyxDeliveryObjection("objection_open")).toBe("resolved");
    expect(resolveRinovyxDeliveryObjection("late_objection")).toBe("resolved");
    expect(() => resolveRinovyxDeliveryObjection("buyer_confirmed")).toThrow();
  });

  it("rejects unknown runtime actions even when the response window has closed", () => {
    expect(() => decideRinovyxDeliveryBuyerResponse({
      state: "awaiting_buyer",
      action: "forged_action" as never,
      now: new Date(window.deadlineAtEpochMs),
      deadlineAt: new Date(window.deadlineAtEpochMs)
    })).toThrow(TypeError);
  });

  it("rejects invalid timestamps and invalid state transitions", () => {
    expect(() => createRinovyxDeliveryNoticeWindow(new Date(Number.NaN))).toThrow(TypeError);
    expect(() => createRinovyxDeliveryNoticeWindow(new Date(8_640_000_000_000_000))).toThrow(RangeError);
    expect(() => decideRinovyxDeliveryBuyerResponse({
      state: "buyer_confirmed", action: "confirm_receipt",
      now: noticedAt, deadlineAt: new Date(window.deadlineAtEpochMs)
    })).toThrow();
    expect(() => recordRinovyxLateDeliveryObjection({
      state: "auto_confirmed", now: noticedAt, deadlineAt: new Date(window.deadlineAtEpochMs)
    })).toThrow();
  });
});
