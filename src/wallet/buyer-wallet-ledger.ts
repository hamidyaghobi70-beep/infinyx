/**
 * Buyer wallet ledger reducer.
 *
 * The wallet stores RINOVYX platform-fee credit only. It never represents
 * seller proceeds, product value, shipping or cash held for withdrawal.
 * Persistence and authorization are enforced independently by PostgreSQL.
 */
export type BuyerWalletEvent =
  | {
      readonly type: "credit_granted";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly amountMinorUnits: string;
      readonly currencyCode: "IRR";
      readonly currencyMinorUnitExponent: 0;
      readonly sourceType: "platform_fee_refund";
      readonly sourceReference: string;
      readonly policyVersion: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "credit_reserved";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly reservationId: string;
      readonly orderId: string;
      readonly amountMinorUnits: string;
      readonly feeQuoteMinorUnits: string;
      readonly quoteDigest: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "credit_reservation_released";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly reservationId: string;
      readonly amountMinorUnits: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "credit_redeemed";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly reservationId: string;
      readonly orderId: string;
      readonly amountMinorUnits: string;
      readonly occurredAt: string;
    };

export interface BuyerWalletSnapshot {
  readonly currencyCode: "IRR";
  readonly currencyMinorUnitExponent: 0;
  readonly totalGrantedMinorUnits: string;
  readonly totalRedeemedMinorUnits: string;
  readonly reservedMinorUnits: string;
  readonly availableMinorUnits: string;
  readonly activeReservations: number;
  readonly lastEventId: string | null;
}

export type BuyerWalletErrorCode =
  | "invalid_event"
  | "duplicate_event_id"
  | "duplicate_idempotency_key"
  | "duplicate_grant_source"
  | "duplicate_reservation"
  | "insufficient_available_credit"
  | "reservation_not_found"
  | "reservation_amount_mismatch"
  | "reservation_order_mismatch"
  | "reservation_already_resolved"
  | "redemption_exceeds_fee_quote";

export class BuyerWalletLedgerError extends Error {
  constructor(readonly code: BuyerWalletErrorCode) {
    super(`Invalid RINOVYX buyer wallet event: ${code}`);
    this.name = "BuyerWalletLedgerError";
  }
}

interface ReservationState {
  readonly reservationId: string;
  readonly orderId: string;
  readonly amount: bigint;
  readonly feeQuote: bigint;
  status: "reserved" | "released" | "redeemed";
}

const ZERO: BuyerWalletSnapshot = Object.freeze({
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0,
  totalGrantedMinorUnits: "0",
  totalRedeemedMinorUnits: "0",
  reservedMinorUnits: "0",
  availableMinorUnits: "0",
  activeReservations: 0,
  lastEventId: null
});

function validId(value: string): boolean {
  return typeof value === "string" && value.trim().length > 0 &&
    value.length <= 160 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function amount(value: string): bigint {
  if (!/^[1-9][0-9]{0,14}$/u.test(value)) {
    throw new BuyerWalletLedgerError("invalid_event");
  }
  return BigInt(value);
}

function validTime(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

function validateEvent(event: BuyerWalletEvent): void {
  if (!validId(event.eventId) || !validId(event.idempotencyKey) ||
      !validTime(event.occurredAt)) {
    throw new BuyerWalletLedgerError("invalid_event");
  }
  if ("amountMinorUnits" in event) amount(event.amountMinorUnits);
  if (event.type === "credit_granted" &&
      (event.currencyCode !== "IRR" || event.currencyMinorUnitExponent !== 0 ||
       event.sourceType !== "platform_fee_refund" ||
       !validId(event.sourceReference) || !validId(event.policyVersion))) {
    throw new BuyerWalletLedgerError("invalid_event");
  }
  if (event.type === "credit_reserved" &&
      (!validId(event.reservationId) || !validId(event.orderId) ||
       !/^[a-f0-9]{64}$/u.test(event.quoteDigest) ||
       amount(event.amountMinorUnits) > amount(event.feeQuoteMinorUnits))) {
    throw new BuyerWalletLedgerError("invalid_event");
  }
  if ((event.type === "credit_reservation_released" || event.type === "credit_redeemed") &&
      !validId(event.reservationId)) {
    throw new BuyerWalletLedgerError("invalid_event");
  }
  if (event.type === "credit_redeemed" && !validId(event.orderId)) {
    throw new BuyerWalletLedgerError("invalid_event");
  }
}

/** Rebuild the buyer's available credit from append-only events. */
export function reduceBuyerWallet(
  events: readonly BuyerWalletEvent[]
): BuyerWalletSnapshot {
  let granted = 0n;
  let redeemed = 0n;
  let reserved = 0n;
  const eventIds = new Set<string>();
  const idempotencyKeys = new Set<string>();
  const grantSources = new Set<string>();
  const reservations = new Map<string, ReservationState>();
  let lastEventId: string | null = null;

  for (const event of events) {
    validateEvent(event);
    if (eventIds.has(event.eventId)) throw new BuyerWalletLedgerError("duplicate_event_id");
    if (idempotencyKeys.has(event.idempotencyKey)) {
      throw new BuyerWalletLedgerError("duplicate_idempotency_key");
    }
    eventIds.add(event.eventId);
    idempotencyKeys.add(event.idempotencyKey);

    switch (event.type) {
      case "credit_granted": {
        const source = `${event.sourceType}:${event.sourceReference}`;
        if (grantSources.has(source)) throw new BuyerWalletLedgerError("duplicate_grant_source");
        grantSources.add(source);
        granted += amount(event.amountMinorUnits);
        break;
      }
      case "credit_reserved": {
        if (reservations.has(event.reservationId)) {
          throw new BuyerWalletLedgerError("duplicate_reservation");
        }
        const value = amount(event.amountMinorUnits);
        const feeQuote = amount(event.feeQuoteMinorUnits);
        if (value > feeQuote) throw new BuyerWalletLedgerError("redemption_exceeds_fee_quote");
        const available = granted - redeemed - reserved;
        if (value > available) throw new BuyerWalletLedgerError("insufficient_available_credit");
        reservations.set(event.reservationId, {
          reservationId: event.reservationId,
          orderId: event.orderId,
          amount: value,
          feeQuote,
          status: "reserved"
        });
        reserved += value;
        break;
      }
      case "credit_reservation_released": {
        const reservation = reservations.get(event.reservationId);
        if (!reservation) throw new BuyerWalletLedgerError("reservation_not_found");
        if (reservation.status !== "reserved") {
          throw new BuyerWalletLedgerError("reservation_already_resolved");
        }
        if (amount(event.amountMinorUnits) !== reservation.amount) {
          throw new BuyerWalletLedgerError("reservation_amount_mismatch");
        }
        reservation.status = "released";
        reserved -= reservation.amount;
        break;
      }
      case "credit_redeemed": {
        const reservation = reservations.get(event.reservationId);
        if (!reservation) throw new BuyerWalletLedgerError("reservation_not_found");
        if (reservation.status !== "reserved") {
          throw new BuyerWalletLedgerError("reservation_already_resolved");
        }
        if (reservation.orderId !== event.orderId) {
          throw new BuyerWalletLedgerError("reservation_order_mismatch");
        }
        const value = amount(event.amountMinorUnits);
        if (value !== reservation.amount || value > reservation.feeQuote) {
          throw new BuyerWalletLedgerError("reservation_amount_mismatch");
        }
        reservation.status = "redeemed";
        reserved -= value;
        redeemed += value;
        break;
      }
    }
    lastEventId = event.eventId;
  }

  const available = granted - redeemed - reserved;
  if (available < 0n) throw new BuyerWalletLedgerError("insufficient_available_credit");
  return Object.freeze({
    currencyCode: "IRR",
    currencyMinorUnitExponent: 0,
    totalGrantedMinorUnits: granted.toString(),
    totalRedeemedMinorUnits: redeemed.toString(),
    reservedMinorUnits: reserved.toString(),
    availableMinorUnits: available.toString(),
    activeReservations: [...reservations.values()].filter(item => item.status === "reserved").length,
    lastEventId
  });
}

export function emptyBuyerWallet(): BuyerWalletSnapshot {
  return ZERO;
}
