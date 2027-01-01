export type RinovyxWalletEvent =
  | {
      readonly type: "buyer_credit_granted";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly buyerUserId: string;
      readonly currencyCode: string;
      readonly amountMinorUnits: string;
      readonly source: "rinovyx";
      readonly occurredAt: string;
    }
  | {
      readonly type: "buyer_credit_reserved";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly buyerUserId: string;
      readonly sellerTenantId: string;
      readonly orderId: string;
      readonly currencyCode: string;
      readonly amountMinorUnits: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "buyer_credit_redeemed";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly buyerUserId: string;
      readonly sellerTenantId: string;
      readonly orderId: string;
      readonly currencyCode: string;
      readonly amountMinorUnits: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "buyer_credit_released";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly buyerUserId: string;
      readonly sellerTenantId: string;
      readonly orderId: string;
      readonly currencyCode: string;
      readonly amountMinorUnits: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "buyer_debt_assessed";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly buyerUserId: string;
      readonly currencyCode: string;
      readonly amountMinorUnits: string;
      readonly creditAppliedMinorUnits: string;
      readonly caseId: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "buyer_debt_settled";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly buyerUserId: string;
      readonly currencyCode: string;
      readonly amountMinorUnits: string;
      readonly settlementReference: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "seller_commission_assessed";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly sellerTenantId: string;
      readonly orderId: string;
      readonly currencyCode: string;
      readonly amountMinorUnits: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "seller_commission_reversed";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly sellerTenantId: string;
      readonly orderId: string;
      readonly currencyCode: string;
      readonly amountMinorUnits: string;
      readonly originalAssessmentEventId: string;
      readonly occurredAt: string;
    }
  | {
      readonly type: "seller_redemption_settled";
      readonly eventId: string;
      readonly idempotencyKey: string;
      readonly sellerTenantId: string;
      readonly orderId: string;
      readonly currencyCode: string;
      readonly amountMinorUnits: string;
      readonly settlementReference: string;
      readonly occurredAt: string;
    };

export interface RinovyxDualWalletSnapshot {
  readonly buyerUserId: string;
  readonly sellerTenantId: string;
  readonly currencyCode: string;
  readonly buyerCreditAvailableMinorUnits: string;
  readonly buyerCreditReservedMinorUnits: string;
  readonly buyerAssessedDebtMinorUnits: string;
  readonly sellerCommissionDebtMinorUnits: string;
  readonly sellerCreditRedemptionReceivableMinorUnits: string;
  readonly newOrdersBlocked: boolean;
  readonly lastEventId: string | null;
}

export type RinovyxDualWalletErrorCode =
  | "invalid_event"
  | "event_identity_mismatch"
  | "duplicate_event_id"
  | "duplicate_idempotency_key"
  | "currency_mismatch"
  | "buyer_credit_insufficient"
  | "buyer_credit_reservation_insufficient"
  | "buyer_debt_credit_application_exceeds_debt"
  | "buyer_debt_settlement_exceeds_balance"
  | "seller_commission_reversal_exceeds_assessment"
  | "seller_redemption_settlement_exceeds_receivable"
  | "original_commission_assessment_not_found"
  | "invalid_event_transition";

export class RinovyxDualWalletError extends Error {
  constructor(readonly code: RinovyxDualWalletErrorCode) {
    super(`Invalid RINOVYX dual-wallet event: ${code}`);
    this.name = "RinovyxDualWalletError";
  }
}

interface MutableState {
  buyerCreditAvailable: bigint;
  buyerCreditReserved: bigint;
  buyerDebt: bigint;
  sellerCommissionDebt: bigint;
  sellerRedemptionReceivable: bigint;
  readonly reservations: Map<string, bigint>;
  readonly commissionAssessments: Map<string, bigint>;
  readonly commissionReversals: Map<string, bigint>;
  readonly redeemedByOrder: Map<string, bigint>;
  readonly redeemedByEvent: Map<string, { readonly orderId: string; readonly amount: bigint }>;
  readonly settledRedemptionsByOrder: Map<string, bigint>;
}

const AMOUNT = /^[1-9][0-9]{0,14}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
const UUID_OR_KEY = /^[^\u0000-\u001f\u007f-\u009f]{1,160}$/u;

function invalid(): never {
  throw new RinovyxDualWalletError("invalid_event");
}

function parseAmount(value: string): bigint {
  if (typeof value !== "string" || !AMOUNT.test(value)) invalid();
  return BigInt(value);
}

function validateEnvelope(event: RinovyxWalletEvent): void {
  if (!event.eventId || !UUID_OR_KEY.test(event.eventId) ||
      !event.idempotencyKey || !UUID_OR_KEY.test(event.idempotencyKey) ||
      !event.buyerUserId && "buyerUserId" in event ||
      !event.sellerTenantId && "sellerTenantId" in event ||
      !CURRENCY.test(event.currencyCode) ||
      typeof event.occurredAt !== "string" ||
      !Number.isFinite(Date.parse(event.occurredAt))) invalid();
  parseAmount(event.amountMinorUnits);
  if ("buyerUserId" in event && !UUID_OR_KEY.test(event.buyerUserId)) invalid();
  if ("sellerTenantId" in event && !UUID_OR_KEY.test(event.sellerTenantId)) invalid();
  if ("orderId" in event && !UUID_OR_KEY.test(event.orderId)) invalid();
}

function requireCurrency(expected: string, actual: string): void {
  if (expected !== actual) throw new RinovyxDualWalletError("currency_mismatch");
}

/**
 * Rebuilds the buyer/seller wallet projection from immutable events.
 * This reducer is a deterministic read model only: database transactions,
 * double-entry postings, authorization, RLS and idempotency constraints remain
 * mandatory at the persistence boundary.
 */
export function rebuildRinovyxDualWalletSnapshot(
  events: readonly RinovyxWalletEvent[],
  buyerUserId: string,
  sellerTenantId: string,
  currencyCode: string
): RinovyxDualWalletSnapshot {
  if (!UUID_OR_KEY.test(buyerUserId) || !UUID_OR_KEY.test(sellerTenantId) ||
      !CURRENCY.test(currencyCode) || !Array.isArray(events)) invalid();

  const state: MutableState = {
    buyerCreditAvailable: 0n,
    buyerCreditReserved: 0n,
    buyerDebt: 0n,
    sellerCommissionDebt: 0n,
    sellerRedemptionReceivable: 0n,
    reservations: new Map(),
    commissionAssessments: new Map(),
    commissionReversals: new Map(),
    redeemedByOrder: new Map(),
    redeemedByEvent: new Map(),
    settledRedemptionsByOrder: new Map()
  };
  const eventIds = new Set<string>();
  const idempotencyKeys = new Set<string>();
  let lastEventId: string | null = null;

  for (const event of events) {
    validateEnvelope(event);
    if (eventIds.has(event.eventId)) throw new RinovyxDualWalletError("duplicate_event_id");
    if (idempotencyKeys.has(event.idempotencyKey)) throw new RinovyxDualWalletError("duplicate_idempotency_key");
    eventIds.add(event.eventId);
    idempotencyKeys.add(event.idempotencyKey);
    requireCurrency(currencyCode, event.currencyCode);

    if ("buyerUserId" in event && event.buyerUserId !== buyerUserId) {
      throw new RinovyxDualWalletError("event_identity_mismatch");
    }
    if ("sellerTenantId" in event && event.sellerTenantId !== sellerTenantId) {
      throw new RinovyxDualWalletError("event_identity_mismatch");
    }
    const amount = parseAmount(event.amountMinorUnits);

    switch (event.type) {
      case "buyer_credit_granted":
        if (event.source !== "rinovyx") invalid();
        state.buyerCreditAvailable += amount;
        break;
      case "buyer_credit_reserved": {
        const orderKey = event.orderId;
        if (state.buyerCreditAvailable < amount) {
          throw new RinovyxDualWalletError("buyer_credit_insufficient");
        }
        state.buyerCreditAvailable -= amount;
        state.buyerCreditReserved += amount;
        state.reservations.set(orderKey, (state.reservations.get(orderKey) ?? 0n) + amount);
        break;
      }
      case "buyer_credit_redeemed": {
        const orderKey = event.orderId;
        const reserved = state.reservations.get(orderKey) ?? 0n;
        if (reserved < amount) {
          throw new RinovyxDualWalletError("buyer_credit_reservation_insufficient");
        }
        state.reservations.set(orderKey, reserved - amount);
        state.buyerCreditReserved -= amount;
        state.sellerRedemptionReceivable += amount;
        state.redeemedByOrder.set(orderKey, (state.redeemedByOrder.get(orderKey) ?? 0n) + amount);
        state.redeemedByEvent.set(event.eventId, { orderId: orderKey, amount });
        break;
      }
      case "buyer_credit_released": {
        const orderKey = event.orderId;
        const reserved = state.reservations.get(orderKey) ?? 0n;
        if (reserved < amount) {
          throw new RinovyxDualWalletError("buyer_credit_reservation_insufficient");
        }
        state.reservations.set(orderKey, reserved - amount);
        state.buyerCreditReserved -= amount;
        state.buyerCreditAvailable += amount;
        break;
      }
      case "buyer_debt_assessed": {
        const creditApplied = parseAmount(event.creditAppliedMinorUnits);
        if (creditApplied > amount) {
          throw new RinovyxDualWalletError("buyer_debt_credit_application_exceeds_debt");
        }
        if (state.buyerCreditAvailable < creditApplied) {
          throw new RinovyxDualWalletError("buyer_credit_insufficient");
        }
        state.buyerCreditAvailable -= creditApplied;
        state.buyerDebt += amount - creditApplied;
        break;
      }
      case "buyer_debt_settled":
        if (state.buyerDebt < amount) {
          throw new RinovyxDualWalletError("buyer_debt_settlement_exceeds_balance");
        }
        state.buyerDebt -= amount;
        break;
      case "seller_commission_assessed":
        state.commissionAssessments.set(event.eventId, amount);
        state.sellerCommissionDebt += amount;
        break;
      case "seller_commission_reversed": {
        const original = state.commissionAssessments.get(event.originalAssessmentEventId);
        if (original === undefined) {
          throw new RinovyxDualWalletError("original_commission_assessment_not_found");
        }
        const reversed = state.commissionReversals.get(event.originalAssessmentEventId) ?? 0n;
        if (reversed + amount > original || state.sellerCommissionDebt < amount) {
          throw new RinovyxDualWalletError("seller_commission_reversal_exceeds_assessment");
        }
        state.commissionReversals.set(event.originalAssessmentEventId, reversed + amount);
        state.sellerCommissionDebt -= amount;
        break;
      }
      case "seller_redemption_settled": {
        const redeemed = state.redeemedByOrder.get(event.orderId) ?? 0n;
        const settled = state.settledRedemptionsByOrder.get(event.orderId) ?? 0n;
        if (settled + amount > redeemed || state.sellerRedemptionReceivable < amount) {
          throw new RinovyxDualWalletError("seller_redemption_settlement_exceeds_receivable");
        }
        state.settledRedemptionsByOrder.set(event.orderId, settled + amount);
        state.sellerRedemptionReceivable -= amount;
        break;
      }
      default:
        throw new RinovyxDualWalletError("invalid_event_transition");
    }
    lastEventId = event.eventId;
  }

  return Object.freeze({
    buyerUserId,
    sellerTenantId,
    currencyCode,
    buyerCreditAvailableMinorUnits: state.buyerCreditAvailable.toString(),
    buyerCreditReservedMinorUnits: state.buyerCreditReserved.toString(),
    buyerAssessedDebtMinorUnits: state.buyerDebt.toString(),
    sellerCommissionDebtMinorUnits: state.sellerCommissionDebt.toString(),
    sellerCreditRedemptionReceivableMinorUnits: state.sellerRedemptionReceivable.toString(),
    newOrdersBlocked: state.buyerDebt > state.buyerCreditAvailable,
    lastEventId
  });
}
