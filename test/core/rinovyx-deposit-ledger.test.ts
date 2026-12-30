import { describe, expect, it } from "vitest";
import {
  reduceRinovyxDepositLedger,
  RinovyxDepositLedgerError,
  type RinovyxDepositLedgerEvent
} from "../../src/core/rinovyx-deposit-ledger.js";

const verified: RinovyxDepositLedgerEvent = {
  type: "deposit_verified", eventId: "e1", idempotencyKey: "i1",
  orderId: "o1", amountMinorUnits: "80000", actorType: "bank", bankTransactionId: "bank-1",
  occurredAt: "2026-12-20T10:00:00.000Z"
};
const manuallyVerified: RinovyxDepositLedgerEvent = {
  type: "deposit_verified", eventId: "manual-e1", idempotencyKey: "manual-i1",
  orderId: "o1", amountMinorUnits: "80000", actorType: "admin", bankTransactionId: null,
  occurredAt: "2026-12-20T10:00:00.000Z"
};
const recognized: RinovyxDepositLedgerEvent = {
  type: "platform_share_recognized", eventId: "e2", idempotencyKey: "i2",
  orderId: "o1", amountMinorUnits: "80000", occurredAt: "2026-12-20T10:00:00.001Z"
};

describe("RINOVYX append-only deposit ledger reducer", () => {
  it("recognizes the entire 7% platform revenue immediately on verified receipt", () => {
    const state = reduceRinovyxDepositLedger("o1", [verified]);
    expect(state.verifiedDepositMinorUnits).toBe("80000");
    expect(state.depositVerifiedAt).toBe("2026-12-20T10:00:00.000Z");
    expect(state.recognizedPlatformShareMinorUnits).toBe("80000");
    expect(state.deliveredAt).toBeNull();
    expect(state.buyerReceivedAt).toBeNull();
  });

  it("accepts authorized manual admin verification without inventing a bank transaction ID", () => {
    const state = reduceRinovyxDepositLedger("o1", [manuallyVerified]);
    expect(state.verifiedDepositMinorUnits).toBe("80000");
    expect(state.recognizedPlatformShareMinorUnits).toBe("80000");
    expect(state.depositVerifiedAt).toBe("2026-12-20T10:00:00.000Z");
  });

  it("requires independent bank identifiers for bank/system verification and forbids them for admin review", () => {
    expect(() => reduceRinovyxDepositLedger("o1", [
      { ...verified, bankTransactionId: null }
    ])).toThrow(new RinovyxDepositLedgerError("invalid_event"));
    expect(() => reduceRinovyxDepositLedger("o1", [
      { ...manuallyVerified, bankTransactionId: "buyer-supplied-reference" }
    ])).toThrow(new RinovyxDepositLedgerError("invalid_event"));
    expect(() => reduceRinovyxDepositLedger("o1", [
      { ...verified, actorType: "buyer" } as unknown as RinovyxDepositLedgerEvent
    ])).toThrow(new RinovyxDepositLedgerError("invalid_event"));
  });

  it("accepts the immutable platform-share accounting event immediately after deposit verification", () => {
    const state = reduceRinovyxDepositLedger("o1", [verified, recognized]);
    expect(state.recognizedPlatformShareMinorUnits).toBe("80000");
  });

  it("rejects duplicate platform-share accounting evidence even with a fresh event and idempotency key", () => {
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified, recognized,
      { ...recognized, eventId: "e3", idempotencyKey: "i3" }
    ])).toThrow(new RinovyxDepositLedgerError("platform_share_already_recognized"));
  });

  it("does not make revenue recognition depend on delivery or the buyer's two-hour response", () => {
    const events: RinovyxDepositLedgerEvent[] = [
      verified,
      recognized,
      { type: "order_delivered", eventId: "e3", idempotencyKey: "i3", orderId: "o1", occurredAt: "2026-12-20T11:00:00.000Z" }
    ];
    const state = reduceRinovyxDepositLedger("o1", events);
    expect(state.recognizedPlatformShareMinorUnits).toBe("80000");
    expect(state.deliveredAt).toBe("2026-12-20T11:00:00.000Z");
    expect(state.buyerReceivedAt).toBeNull();
  });

  it("rejects delivery timestamped before independent deposit verification", () => {
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified,
      { type: "order_delivered", eventId: "e2", idempotencyKey: "i2", orderId: "o1", occurredAt: "2026-12-20T09:59:59.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("delivery_before_verified_deposit"));
  });

  it("keeps buyer receipt confirmation independently bound to a delivered order", () => {
    const delivered: RinovyxDepositLedgerEvent[] = [
      verified,
      recognized,
      { type: "order_delivered", eventId: "e3", idempotencyKey: "i3", orderId: "o1", occurredAt: "2026-12-20T11:00:00.000Z" }
    ];
    const receiptEvents: RinovyxDepositLedgerEvent[] = [
      ...delivered,
      { type: "buyer_receipt_confirmed", eventId: "e4", idempotencyKey: "i4", orderId: "o1", occurredAt: "2026-12-20T11:00:30.000Z" }
    ];
    expect(reduceRinovyxDepositLedger("o1", receiptEvents).buyerReceivedAt).toBe("2026-12-20T11:00:30.000Z");
    expect(() => reduceRinovyxDepositLedger("o1", [
      ...receiptEvents,
      { type: "buyer_receipt_confirmed", eventId: "e5", idempotencyKey: "i5", orderId: "o1", occurredAt: "2026-12-20T11:00:40.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("buyer_receipt_already_confirmed"));
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified,
      recognized,
      { type: "order_delivered", eventId: "e3", idempotencyKey: "i3", orderId: "o1", occurredAt: "2026-12-20T11:00:00.000Z" },
      { type: "buyer_receipt_confirmed", eventId: "e4", idempotencyKey: "i4", orderId: "o1", occurredAt: "2026-12-20T10:59:59.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("buyer_receipt_before_delivery"));
  });

  it("requires an initiated refund and matches its reference and amount", () => {
    const events: RinovyxDepositLedgerEvent[] = [
      verified, recognized,
      { type: "refund_initiated", eventId: "e3", idempotencyKey: "i3", orderId: "o1", amountMinorUnits: "80000", refundReference: "refund-1", occurredAt: "2026-12-20T10:10:00.000Z" },
      { type: "refund_completed", eventId: "e4", idempotencyKey: "i4", orderId: "o1", amountMinorUnits: "80000", refundReference: "refund-1", occurredAt: "2026-12-20T10:20:00.000Z" }
    ];
    const state = reduceRinovyxDepositLedger("o1", events);
    expect(state.refundCompletedMinorUnits).toBe("80000");
    expect(state.pendingRefundMinorUnits).toBe("0");
    expect(state.recognizedPlatformShareMinorUnits).toBe("0");
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified, recognized,
      { ...events[2]!, eventId: "x3", idempotencyKey: "x3" },
      { ...events[3]!, eventId: "x4", idempotencyKey: "x4", refundReference: "wrong" }
    ])).toThrow(RinovyxDepositLedgerError);
  });

  it("rejects refund initiation before verified receipt and refund completion before initiation", () => {
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified, recognized,
      { type: "refund_initiated", eventId: "e3", idempotencyKey: "i3", orderId: "o1", amountMinorUnits: "80000", refundReference: "early", occurredAt: "2026-12-20T09:59:59.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("refund_before_verified_deposit"));

    expect(() => reduceRinovyxDepositLedger("o1", [
      verified, recognized,
      { type: "refund_initiated", eventId: "e3", idempotencyKey: "i3", orderId: "o1", amountMinorUnits: "80000", refundReference: "late", occurredAt: "2026-12-20T10:10:00.000Z" },
      { type: "refund_completed", eventId: "e4", idempotencyKey: "i4", orderId: "o1", amountMinorUnits: "80000", refundReference: "late", occurredAt: "2026-12-20T10:09:59.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("refund_completed_before_initiated"));
  });

  it("allows only a full-deposit reversal after immediate revenue recognition", () => {
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified, recognized,
      { type: "refund_initiated", eventId: "e3", idempotencyKey: "i3", orderId: "o1", amountMinorUnits: "20000", refundReference: "partial", occurredAt: "2026-12-20T10:10:00.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("refund_after_platform_share_requires_reversal"));
    const fullRefund = reduceRinovyxDepositLedger("o1", [
      verified, recognized,
      { type: "refund_initiated", eventId: "e3", idempotencyKey: "i3", orderId: "o1", amountMinorUnits: "80000", refundReference: "full", occurredAt: "2026-12-20T10:10:00.000Z" },
      { type: "refund_completed", eventId: "e4", idempotencyKey: "i4", orderId: "o1", amountMinorUnits: "80000", refundReference: "full", occurredAt: "2026-12-20T10:20:00.000Z" }
    ]);
    expect(fullRefund.recognizedPlatformShareMinorUnits).toBe("0");
  });

  it("rejects platform-share evidence before verified receipt or with an incorrect amount", () => {
    expect(() => reduceRinovyxDepositLedger("o1", [recognized]))
      .toThrow(new RinovyxDepositLedgerError("deposit_not_verified"));
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified,
      { ...recognized, amountMinorUnits: "79999" }
    ])).toThrow(new RinovyxDepositLedgerError("platform_share_amount_mismatch"));
  });

  it("rejects over-refunds, duplicate bank transactions, and duplicate idempotency keys", () => {
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified, recognized,
      { type: "refund_initiated", eventId: "e3", idempotencyKey: "i3", orderId: "o1", amountMinorUnits: "80001", refundReference: "r1", occurredAt: "2026-12-20T10:10:00.000Z" }
    ])).toThrow(RinovyxDepositLedgerError);
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified,
      { ...verified, eventId: "e2", idempotencyKey: "i2" }
    ])).toThrow(RinovyxDepositLedgerError);
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified,
      { type: "order_delivered", eventId: "e2", idempotencyKey: "i1", orderId: "o1", occurredAt: "2026-12-20T11:00:00.000Z" }
    ])).toThrow(RinovyxDepositLedgerError);
  });

  it("rejects events for a different order and delivery before payment verification", () => {
    expect(() => reduceRinovyxDepositLedger("o1", [{ ...verified, orderId: "o2" }]))
      .toThrow(RinovyxDepositLedgerError);
    expect(() => reduceRinovyxDepositLedger("o1", [
      { type: "order_delivered", eventId: "e1", idempotencyKey: "i1", orderId: "o1", occurredAt: "2026-12-20T11:00:00.000Z" }
    ])).toThrow(RinovyxDepositLedgerError);
  });
});
