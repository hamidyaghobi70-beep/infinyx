import { describe, expect, it } from "vitest";
import {
  reduceRinovyxDepositLedger,
  RinovyxDepositLedgerError,
  type RinovyxDepositLedgerEvent
} from "../../src/core/rinovyx-deposit-ledger.js";

const verified: RinovyxDepositLedgerEvent = {
  type: "deposit_verified", eventId: "e1", idempotencyKey: "i1",
  orderId: "o1", amountMinorUnits: "80000", bankTransactionId: "bank-1",
  occurredAt: "2026-12-20T10:00:00.000Z"
};

describe("RINOVYX append-only deposit ledger reducer", () => {
  it("keeps a verified deposit as a distinct balance until delivery and recognition", () => {
    const state = reduceRinovyxDepositLedger("o1", [verified]);
    expect(state.verifiedDepositMinorUnits).toBe("80000");
    expect(state.depositVerifiedAt).toBe("2026-12-20T10:00:00.000Z");
    expect(state.recognizedPlatformShareMinorUnits).toBe("0");
    expect(state.deliveredAt).toBeNull();
    expect(state.buyerReceivedAt).toBeNull();
  });

  it("recognizes the platform share only after delivery and buyer receipt confirmation", () => {
    const events: RinovyxDepositLedgerEvent[] = [
      verified,
      { type: "order_delivered", eventId: "e2", idempotencyKey: "i2", orderId: "o1", occurredAt: "2026-12-20T11:00:00.000Z" },
      { type: "buyer_receipt_confirmed", eventId: "e3", idempotencyKey: "i3", orderId: "o1", occurredAt: "2026-12-20T11:00:30.000Z" },
      { type: "platform_share_recognized", eventId: "e4", idempotencyKey: "i4", orderId: "o1", amountMinorUnits: "80000", occurredAt: "2026-12-20T11:01:00.000Z" }
    ];
    expect(reduceRinovyxDepositLedger("o1", events).recognizedPlatformShareMinorUnits).toBe("80000");
  });

  it("rejects delivery timestamped before independent deposit verification", () => {
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified,
      { type: "order_delivered", eventId: "e2", idempotencyKey: "i2", orderId: "o1", occurredAt: "2026-12-20T09:59:59.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("delivery_before_verified_deposit"));
  });

  it("does not recognize commission after delivery until the buyer confirms receipt", () => {
    const delivered: RinovyxDepositLedgerEvent[] = [
      verified,
      { type: "order_delivered", eventId: "e2", idempotencyKey: "i2", orderId: "o1", occurredAt: "2026-12-20T11:00:00.000Z" }
    ];
    expect(() => reduceRinovyxDepositLedger("o1", [
      ...delivered,
      { type: "platform_share_recognized", eventId: "e3", idempotencyKey: "i3", orderId: "o1", amountMinorUnits: "80000", occurredAt: "2026-12-20T11:01:00.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("platform_share_before_buyer_receipt"));
    const receiptEvents: RinovyxDepositLedgerEvent[] = [
      ...delivered,
      { type: "buyer_receipt_confirmed", eventId: "e3", idempotencyKey: "i3", orderId: "o1", occurredAt: "2026-12-20T11:00:30.000Z" }
    ];
    expect(reduceRinovyxDepositLedger("o1", receiptEvents).buyerReceivedAt).toBe("2026-12-20T11:00:30.000Z");
    expect(() => reduceRinovyxDepositLedger("o1", [
      ...receiptEvents,
      { type: "buyer_receipt_confirmed", eventId: "e4", idempotencyKey: "i4", orderId: "o1", occurredAt: "2026-12-20T11:00:40.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("buyer_receipt_already_confirmed"));
    expect(() => reduceRinovyxDepositLedger("o1", [
      ...delivered,
      { type: "buyer_receipt_confirmed", eventId: "e3", idempotencyKey: "i3", orderId: "o1", occurredAt: "2026-12-20T10:59:59.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("buyer_receipt_before_delivery"));
    expect(() => reduceRinovyxDepositLedger("o1", [
      ...receiptEvents,
      { type: "platform_share_recognized", eventId: "e4", idempotencyKey: "i4", orderId: "o1", amountMinorUnits: "80000", occurredAt: "2026-12-20T11:00:20.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("platform_share_before_buyer_receipt"));
  });

  it("requires an initiated refund and matches its reference and amount", () => {
    const events: RinovyxDepositLedgerEvent[] = [
      verified,
      { type: "refund_initiated", eventId: "e2", idempotencyKey: "i2", orderId: "o1", amountMinorUnits: "80000", refundReference: "refund-1", occurredAt: "2026-12-20T10:10:00.000Z" },
      { type: "refund_completed", eventId: "e3", idempotencyKey: "i3", orderId: "o1", amountMinorUnits: "80000", refundReference: "refund-1", occurredAt: "2026-12-20T10:20:00.000Z" }
    ];
    const state = reduceRinovyxDepositLedger("o1", events);
    expect(state.refundCompletedMinorUnits).toBe("80000");
    expect(state.pendingRefundMinorUnits).toBe("0");
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified,
      { ...events[1]!, eventId: "x2", idempotencyKey: "x2" },
      { ...events[2]!, eventId: "x3", idempotencyKey: "x3", refundReference: "wrong" }
    ])).toThrow(RinovyxDepositLedgerError);
  });

  it("does not recognize a refunded deposit as platform share", () => {
    const events: RinovyxDepositLedgerEvent[] = [
      verified,
      { type: "refund_initiated", eventId: "e2", idempotencyKey: "i2", orderId: "o1", amountMinorUnits: "80000", refundReference: "r1", occurredAt: "2026-12-20T10:10:00.000Z" },
      { type: "refund_completed", eventId: "e3", idempotencyKey: "i3", orderId: "o1", amountMinorUnits: "80000", refundReference: "r1", occurredAt: "2026-12-20T10:20:00.000Z" },
      { type: "order_delivered", eventId: "e4", idempotencyKey: "i4", orderId: "o1", occurredAt: "2026-12-20T11:00:00.000Z" }
    ];
    expect(() => reduceRinovyxDepositLedger("o1", [
      ...events,
      { type: "platform_share_recognized", eventId: "e5", idempotencyKey: "i5", orderId: "o1", amountMinorUnits: "80000", occurredAt: "2026-12-20T11:01:00.000Z" }
    ])).toThrow(RinovyxDepositLedgerError);
  });

  it("blocks post-recognition refunds until the commission-reversal workflow exists", () => {
    const events: RinovyxDepositLedgerEvent[] = [
      verified,
      { type: "order_delivered", eventId: "e2", idempotencyKey: "i2", orderId: "o1", occurredAt: "2026-12-20T11:00:00.000Z" },
      { type: "buyer_receipt_confirmed", eventId: "e3", idempotencyKey: "i3", orderId: "o1", occurredAt: "2026-12-20T11:00:30.000Z" },
      { type: "platform_share_recognized", eventId: "e4", idempotencyKey: "i4", orderId: "o1", amountMinorUnits: "80000", occurredAt: "2026-12-20T11:01:00.000Z" }
    ];
    expect(() => reduceRinovyxDepositLedger("o1", [
      ...events,
      { type: "refund_initiated", eventId: "e5", idempotencyKey: "i5", orderId: "o1", amountMinorUnits: "20000", refundReference: "r2", occurredAt: "2026-12-20T12:00:00.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("refund_after_platform_share_requires_reversal"));
  });

  it("does not recognize platform share while a refund is still pending", () => {
    const events: RinovyxDepositLedgerEvent[] = [
      verified,
      { type: "order_delivered", eventId: "e2", idempotencyKey: "i2", orderId: "o1", occurredAt: "2026-12-20T11:00:00.000Z" },
      { type: "buyer_receipt_confirmed", eventId: "e3", idempotencyKey: "i3", orderId: "o1", occurredAt: "2026-12-20T11:00:30.000Z" },
      { type: "refund_initiated", eventId: "e4", idempotencyKey: "i4", orderId: "o1", amountMinorUnits: "20000", refundReference: "r2", occurredAt: "2026-12-20T11:00:45.000Z" }
    ];
    expect(() => reduceRinovyxDepositLedger("o1", [
      ...events,
      { type: "platform_share_recognized", eventId: "e5", idempotencyKey: "i5", orderId: "o1", amountMinorUnits: "80000", occurredAt: "2026-12-20T11:01:00.000Z" }
    ])).toThrow(new RinovyxDepositLedgerError("refund_in_progress"));
  });

  it("rejects over-refunds, duplicate bank transactions, and duplicate idempotency keys", () => {
    expect(() => reduceRinovyxDepositLedger("o1", [
      verified,
      { type: "refund_initiated", eventId: "e2", idempotencyKey: "i2", orderId: "o1", amountMinorUnits: "80001", refundReference: "r1", occurredAt: "2026-12-20T10:10:00.000Z" }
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
