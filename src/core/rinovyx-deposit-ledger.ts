/**
 * The buyer-paid 7% is RINOVYX platform revenue as soon as actual receipt is
 * verified and the deposit_verified event is committed. Delivery/confirmation
 * events are operational only. A valid full-deposit refund is a separately
 * governed reversal; seller-direct 93% never enters RINOVYX custody or books.
 */
export type RinovyxDepositLedgerEvent =
  | {
      readonly type: "deposit_verified";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly orderId: string;
      readonly amountMinorUnits: string;
      readonly actorType: "admin" | "bank" | "system";
      readonly bankTransactionId: string | null;
      readonly occurredAt: string;
    }
  | {
      readonly type: "refund_initiated";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly orderId: string;
      readonly amountMinorUnits: string;
      readonly refundReference: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "refund_completed";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly orderId: string;
      readonly amountMinorUnits: string;
      readonly refundReference: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "order_delivered";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly orderId: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "buyer_receipt_confirmed";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly orderId: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "platform_share_recognized";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly orderId: string;
      readonly amountMinorUnits: string;
      readonly occurredAt: string;
    };

export interface RinovyxDepositLedgerSnapshot {
  readonly orderId: string;
  readonly verifiedDepositMinorUnits: string | null;
  readonly depositVerifiedAt: string | null;
  readonly refundInitiatedMinorUnits: string;
  readonly refundCompletedMinorUnits: string;
  readonly pendingRefundMinorUnits: string;
  readonly deliveredAt: string | null;
  readonly buyerReceivedAt: string | null;
  readonly recognizedPlatformShareMinorUnits: string;
  readonly lastEventId: string | null;
}

export type RinovyxDepositLedgerErrorCode =
  | "invalid_event"
  | "duplicate_event_id"
  | "duplicate_idempotency_key"
  | "duplicate_bank_transaction"
  | "deposit_already_verified"
  | "deposit_not_verified"
  | "refund_exceeds_available_deposit"
  | "refund_reference_mismatch"
  | "refund_before_verified_deposit"
  | "refund_completed_before_initiated"
  | "refund_not_pending"
  | "refund_in_progress"
  | "refund_after_platform_share_requires_reversal"
  | "order_already_delivered"
  | "delivery_before_verified_deposit"
  | "buyer_receipt_before_delivery"
  | "buyer_receipt_already_confirmed"
  | "platform_share_before_buyer_receipt"
  | "platform_share_amount_mismatch"
  | "platform_share_already_recognized"
  | "event_order_mismatch";

export class RinovyxDepositLedgerError extends Error {
  constructor(readonly code: RinovyxDepositLedgerErrorCode) {
    super(`Invalid RINOVYX deposit ledger event: ${code}`);
    this.name = "RinovyxDepositLedgerError";
  }
}

const EMPTY_SNAPSHOT = (orderId: string): RinovyxDepositLedgerSnapshot => ({
  orderId,
  verifiedDepositMinorUnits: null,
  depositVerifiedAt: null,
  refundInitiatedMinorUnits: "0",
  refundCompletedMinorUnits: "0",
  pendingRefundMinorUnits: "0",
  deliveredAt: null,
  buyerReceivedAt: null,
  recognizedPlatformShareMinorUnits: "0",
  lastEventId: null
});

function isAmount(value: string): boolean {
  return /^[1-9][0-9]{0,14}$/u.test(value);
}

function validTimestamp(value: string): boolean {
  return Number.isFinite(new Date(value).getTime());
}

function requireValidEvent(event: RinovyxDepositLedgerEvent): void {
  if (!event.eventId.trim() || !event.idempotencyKey.trim() ||
      !event.orderId.trim() || !validTimestamp(event.occurredAt)) {
    throw new RinovyxDepositLedgerError("invalid_event");
  }
  if ("amountMinorUnits" in event && !isAmount(event.amountMinorUnits)) {
    throw new RinovyxDepositLedgerError("invalid_event");
  }
  if (event.type === "deposit_verified" && (
      !["admin", "bank", "system"].includes(event.actorType) ||
      (event.actorType === "admin" && event.bankTransactionId !== null) ||
      ((event.actorType === "bank" || event.actorType === "system") &&
        (typeof event.bankTransactionId !== "string" || !event.bankTransactionId.trim()))
  )) {
    throw new RinovyxDepositLedgerError("invalid_event");
  }
  if ((event.type === "refund_initiated" || event.type === "refund_completed") &&
      !event.refundReference.trim()) {
    throw new RinovyxDepositLedgerError("invalid_event");
  }
}

/**
 * Rebuild an order's financial state from its immutable event stream.
 * Database callers must append events and enforce event/idempotency/bank
 * transaction uniqueness in the same database transaction as state changes.
 * This reducer is a domain guard, not a persistence or accounting substitute.
 */
export function reduceRinovyxDepositLedger(
  orderId: string,
  events: readonly RinovyxDepositLedgerEvent[]
): RinovyxDepositLedgerSnapshot {
  if (!orderId.trim()) throw new RinovyxDepositLedgerError("invalid_event");

  const eventIds = new Set<string>();
  const idempotencyKeys = new Set<string>();
  const bankTransactionIds = new Set<string>();
  let snapshot = EMPTY_SNAPSHOT(orderId);
  let pendingRefundReference: string | null = null;
  let pendingRefundAmount = 0n;
  let pendingRefundInitiatedAt: number | null = null;
  let refundInitiated = 0n;
  let refundCompleted = 0n;
  let recognizedShare = 0n;
  let platformShareEvidenceRecorded = false;

  for (const event of events) {
    requireValidEvent(event);
    if (event.orderId !== orderId) throw new RinovyxDepositLedgerError("event_order_mismatch");
    if (eventIds.has(event.eventId)) throw new RinovyxDepositLedgerError("duplicate_event_id");
    if (idempotencyKeys.has(event.idempotencyKey)) throw new RinovyxDepositLedgerError("duplicate_idempotency_key");
    eventIds.add(event.eventId);
    idempotencyKeys.add(event.idempotencyKey);

    switch (event.type) {
      case "deposit_verified": {
        if (snapshot.verifiedDepositMinorUnits !== null) {
          throw new RinovyxDepositLedgerError("deposit_already_verified");
        }
        if (event.bankTransactionId !== null) {
          if (bankTransactionIds.has(event.bankTransactionId)) {
            throw new RinovyxDepositLedgerError("duplicate_bank_transaction");
          }
          bankTransactionIds.add(event.bankTransactionId);
        }
        recognizedShare = BigInt(event.amountMinorUnits);
        snapshot = {
          ...snapshot,
          verifiedDepositMinorUnits: event.amountMinorUnits,
          depositVerifiedAt: event.occurredAt
        };
        break;
      }
      case "refund_initiated": {
        if (snapshot.verifiedDepositMinorUnits === null) {
          throw new RinovyxDepositLedgerError("deposit_not_verified");
        }
        if (pendingRefundReference !== null) {
          throw new RinovyxDepositLedgerError("refund_not_pending");
        }
        if (snapshot.depositVerifiedAt === null ||
            new Date(event.occurredAt).getTime() < new Date(snapshot.depositVerifiedAt).getTime()) {
          throw new RinovyxDepositLedgerError("refund_before_verified_deposit");
        }
        const available = BigInt(snapshot.verifiedDepositMinorUnits) - refundCompleted - pendingRefundAmount;
        const amount = BigInt(event.amountMinorUnits);
        if (recognizedShare > 0n && amount !== BigInt(snapshot.verifiedDepositMinorUnits)) {
          throw new RinovyxDepositLedgerError("refund_after_platform_share_requires_reversal");
        }
        if (amount > available) throw new RinovyxDepositLedgerError("refund_exceeds_available_deposit");
        pendingRefundReference = event.refundReference;
        pendingRefundAmount = amount;
        pendingRefundInitiatedAt = new Date(event.occurredAt).getTime();
        refundInitiated += amount;
        break;
      }
      case "refund_completed": {
        if (pendingRefundReference === null || pendingRefundAmount === 0n) {
          throw new RinovyxDepositLedgerError("refund_not_pending");
        }
        if (pendingRefundInitiatedAt === null ||
            new Date(event.occurredAt).getTime() < pendingRefundInitiatedAt) {
          throw new RinovyxDepositLedgerError("refund_completed_before_initiated");
        }
        if (event.refundReference !== pendingRefundReference) {
          throw new RinovyxDepositLedgerError("refund_reference_mismatch");
        }
        if (BigInt(event.amountMinorUnits) !== pendingRefundAmount) {
          throw new RinovyxDepositLedgerError("refund_reference_mismatch");
        }
        refundCompleted += pendingRefundAmount;
        if (recognizedShare > 0n) {
          recognizedShare -= pendingRefundAmount;
        }
        pendingRefundReference = null;
        pendingRefundAmount = 0n;
        pendingRefundInitiatedAt = null;
        break;
      }
      case "order_delivered": {
        if (snapshot.verifiedDepositMinorUnits === null || snapshot.depositVerifiedAt === null ||
            new Date(event.occurredAt).getTime() < new Date(snapshot.depositVerifiedAt).getTime()) {
          throw new RinovyxDepositLedgerError("delivery_before_verified_deposit");
        }
        if (snapshot.deliveredAt !== null) throw new RinovyxDepositLedgerError("order_already_delivered");
        if (pendingRefundReference !== null) throw new RinovyxDepositLedgerError("refund_not_pending");
        if (refundCompleted >= BigInt(snapshot.verifiedDepositMinorUnits)) {
          throw new RinovyxDepositLedgerError("deposit_not_verified");
        }
        snapshot = { ...snapshot, deliveredAt: event.occurredAt };
        break;
      }
      case "buyer_receipt_confirmed": {
        if (snapshot.deliveredAt === null ||
            new Date(event.occurredAt).getTime() < new Date(snapshot.deliveredAt).getTime()) {
          throw new RinovyxDepositLedgerError("buyer_receipt_before_delivery");
        }
        if (snapshot.buyerReceivedAt !== null) throw new RinovyxDepositLedgerError("buyer_receipt_already_confirmed");
        snapshot = { ...snapshot, buyerReceivedAt: event.occurredAt };
        break;
      }
      case "platform_share_recognized": {
        if (platformShareEvidenceRecorded) {
          throw new RinovyxDepositLedgerError("platform_share_already_recognized");
        }
        if (snapshot.verifiedDepositMinorUnits === null || snapshot.depositVerifiedAt === null ||
            new Date(event.occurredAt).getTime() < new Date(snapshot.depositVerifiedAt).getTime()) {
          throw new RinovyxDepositLedgerError("deposit_not_verified");
        }
        if (pendingRefundReference !== null) throw new RinovyxDepositLedgerError("refund_in_progress");
        if (recognizedShare === 0n) throw new RinovyxDepositLedgerError("platform_share_amount_mismatch");
        if (BigInt(event.amountMinorUnits) !== BigInt(snapshot.verifiedDepositMinorUnits)) {
          throw new RinovyxDepositLedgerError("platform_share_amount_mismatch");
        }
        // This event is the append-only accounting evidence for revenue that was
        // recognized at deposit_verified; it does not recognize revenue a second time.
        platformShareEvidenceRecorded = true;
        break;
      }
    }

    snapshot = {
      ...snapshot,
      refundInitiatedMinorUnits: refundInitiated.toString(),
      refundCompletedMinorUnits: refundCompleted.toString(),
      pendingRefundMinorUnits: pendingRefundAmount.toString(),
      recognizedPlatformShareMinorUnits: recognizedShare.toString(),
      lastEventId: event.eventId
    };
  }

  return snapshot;
}
