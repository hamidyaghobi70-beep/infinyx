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
    expect(window.noticedAt.toISOString()).toBe(noticedAt.toISOString());
    expect(window.deadlineAt.toISOString()).toBe("2026-12-20T12:00:00.000Z");
    expect(window.deadlineAt.getTime() - window.noticedAt.getTime())
      .toBe(RINOVYX_BUYER_DELIVERY_RESPONSE_WINDOW_MS);
  });

  it("does not mutate the caller's notice timestamp", () => {
    const source = new Date(noticedAt);
    const result = createRinovyxDeliveryNoticeWindow(source);
    source.setUTCFullYear(2030);
    expect(result.noticedAt.toISOString()).toBe("2026-12-20T10:00:00.000Z");
  });

  it("accepts buyer confirmation strictly before the deadline", () => {
    expect(decideRinovyxDeliveryBuyerResponse({
      state: "awaiting_buyer", action: "confirm_receipt",
      now: new Date("2026-12-20T11:59:59.999Z"), deadlineAt: window.deadlineAt
    })).toEqual({ kind: "buyer_confirmed", nextState: "buyer_confirmed" });
  });

  it("places a financial hold for an objection submitted before the deadline", () => {
    expect(decideRinovyxDeliveryBuyerResponse({
      state: "awaiting_buyer", action: "object_delivery",
      now: new Date("2026-12-20T11:59:59.999Z"), deadlineAt: window.deadlineAt
    })).toEqual({ kind: "objection_open", nextState: "objection_open", financialHold: true });
  });

  it("closes the operational response window at the exact deadline", () => {
    expect(decideRinovyxDeliveryBuyerResponse({
      state: "awaiting_buyer", action: "object_delivery",
      now: window.deadlineAt, deadlineAt: window.deadlineAt
    })).toEqual({ kind: "window_closed", nextState: "auto_confirmed" });
  });

  it("preserves late objections as a separate held state", () => {
    expect(recordRinovyxLateDeliveryObjection({
      state: "auto_confirmed",
      now: new Date("2026-12-20T12:05:00.000Z"),
      deadlineAt: window.deadlineAt
    })).toEqual({ kind: "late_objection", nextState: "late_objection", financialHold: true });
  });

  it("allows resolution only from an objection state", () => {
    expect(resolveRinovyxDeliveryObjection("objection_open")).toBe("resolved");
    expect(resolveRinovyxDeliveryObjection("late_objection")).toBe("resolved");
    expect(() => resolveRinovyxDeliveryObjection("buyer_confirmed")).toThrow();
  });

  it("rejects invalid timestamps and invalid state transitions", () => {
    expect(() => createRinovyxDeliveryNoticeWindow(new Date(Number.NaN))).toThrow(TypeError);
    expect(() => decideRinovyxDeliveryBuyerResponse({
      state: "buyer_confirmed", action: "confirm_receipt",
      now: noticedAt, deadlineAt: window.deadlineAt
    })).toThrow();
    expect(() => recordRinovyxLateDeliveryObjection({
      state: "auto_confirmed", now: noticedAt, deadlineAt: window.deadlineAt
    })).toThrow();
  });
});
