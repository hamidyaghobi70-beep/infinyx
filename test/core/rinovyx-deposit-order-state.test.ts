import { describe, expect, it } from "vitest";
import {
  canRevealRinovyxSellerContact,
  RinovyxInvalidDepositOrderTransitionError,
  transitionRinovyxDepositOrder
} from "../../src/core/rinovyx-deposit-order-state.js";

describe("RINOVYX deposit order state machine", () => {
  const awaiting = { orderStatus: "awaiting_deposit_verification", paymentStatus: "deposit_due" } as const;

  it("keeps a buyer-reported transfer pending and confirms only after verification", () => {
    const reported = transitionRinovyxDepositOrder(awaiting, "payment_reported");
    expect(reported).toEqual({
      orderStatus: "awaiting_deposit_verification",
      paymentStatus: "payment_reported"
    });
    expect(transitionRinovyxDepositOrder(reported, "payment_verified")).toEqual({
      orderStatus: "confirmed",
      paymentStatus: "deposit_verified"
    });
  });

  it("routes unverifiable payment into reconciliation without confirming the order", () => {
    const reported = transitionRinovyxDepositOrder(awaiting, "payment_reported");
    expect(transitionRinovyxDepositOrder(reported, "payment_verification_failed")).toEqual({
      orderStatus: "awaiting_deposit_verification",
      paymentStatus: "reconciliation_exception"
    });
  });

  it("can resolve a reconciliation exception only through an explicit verified or unpaid outcome", () => {
    const reported = transitionRinovyxDepositOrder(awaiting, "payment_reported");
    const exception = transitionRinovyxDepositOrder(reported, "payment_verification_failed");

    expect(transitionRinovyxDepositOrder(exception, "payment_verified_after_reconciliation")).toEqual({
      orderStatus: "confirmed",
      paymentStatus: "deposit_verified"
    });
    expect(transitionRinovyxDepositOrder(exception, "payment_reconciliation_cleared_unpaid")).toEqual({
      orderStatus: "awaiting_deposit_verification",
      paymentStatus: "deposit_due"
    });
    expect(() => transitionRinovyxDepositOrder(exception, "seller_accepted"))
      .toThrow(RinovyxInvalidDepositOrderTransitionError);
  });

  it("does not allow seller acceptance before verified payment", () => {
    expect(() => transitionRinovyxDepositOrder(awaiting, "seller_accepted"))
      .toThrow(RinovyxInvalidDepositOrderTransitionError);
  });

  it("releases order-scoped contact immediately after verified deposit confirmation", () => {
    expect(canRevealRinovyxSellerContact("awaiting_deposit_verification")).toBe(false);
    expect(canRevealRinovyxSellerContact("confirmed")).toBe(true);
    expect(canRevealRinovyxSellerContact("seller_accepted")).toBe(true);
    expect(canRevealRinovyxSellerContact("preparing")).toBe(true);
    expect(canRevealRinovyxSellerContact("cancelled")).toBe(false);
    expect(canRevealRinovyxSellerContact("returned")).toBe(false);
  });

  it("requires a refund workflow when seller rejects or cancels", () => {
    const confirmed = { orderStatus: "confirmed", paymentStatus: "deposit_verified" } as const;
    const cancelled = transitionRinovyxDepositOrder(confirmed, "seller_rejected");
    expect(cancelled).toEqual({ orderStatus: "cancelled", paymentStatus: "refund_pending" });
    const inProgress = transitionRinovyxDepositOrder(cancelled, "refund_started");
    expect(inProgress.paymentStatus).toBe("refund_in_progress");
    expect(transitionRinovyxDepositOrder(inProgress, "refund_completed").paymentStatus).toBe("refunded");
  });

  it("rejects skipped or out-of-order transitions", () => {
    expect(() => transitionRinovyxDepositOrder(awaiting, "payment_verified"))
      .toThrow(RinovyxInvalidDepositOrderTransitionError);
    expect(() => transitionRinovyxDepositOrder(
      { orderStatus: "seller_accepted", paymentStatus: "deposit_verified" },
      "delivered"
    )).toThrow(RinovyxInvalidDepositOrderTransitionError);
  });
});
