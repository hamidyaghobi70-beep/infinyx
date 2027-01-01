export type RinovyxWalletEvent =
  | { readonly type: "buyer_credit_granted"; readonly eventId: string; readonly idempotencyKey: string; readonly buyerUserId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly source: "rinovyx"; readonly occurredAt: string }
  | { readonly type: "buyer_credit_reserved"; readonly eventId: string; readonly idempotencyKey: string; readonly buyerUserId: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly occurredAt: string }
  | { readonly type: "buyer_credit_redeemed"; readonly eventId: string; readonly idempotencyKey: string; readonly buyerUserId: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly occurredAt: string }
  | { readonly type: "buyer_credit_released"; readonly eventId: string; readonly idempotencyKey: string; readonly buyerUserId: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly occurredAt: string }
  | { readonly type: "buyer_debt_assessed"; readonly eventId: string; readonly idempotencyKey: string; readonly buyerUserId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly creditAppliedMinorUnits: string; readonly caseId: string; readonly occurredAt: string }
  | { readonly type: "buyer_debt_settled"; readonly eventId: string; readonly idempotencyKey: string; readonly buyerUserId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly settlementReference: string; readonly occurredAt: string }
  | { readonly type: "seller_commission_assessed"; readonly eventId: string; readonly idempotencyKey: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly occurredAt: string }
  | { readonly type: "seller_commission_reversed"; readonly eventId: string; readonly idempotencyKey: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly originalAssessmentEventId: string; readonly occurredAt: string }
  | { readonly type: "seller_redemption_settled"; readonly eventId: string; readonly idempotencyKey: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly settlementReference: string; readonly occurredAt: string };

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
  | "invalid_event" | "duplicate_event_id" | "duplicate_idempotency_key"
  | "currency_mismatch" | "buyer_credit_insufficient"
  | "buyer_credit_reservation_insufficient" | "buyer_debt_credit_application_exceeds_debt"
  | "buyer_debt_settlement_exceeds_balance" | "seller_commission_reversal_exceeds_assessment"
  | "seller_redemption_settlement_exceeds_receivable" | "original_commission_assessment_not_found" | "seller_commission_assessment_duplicate" | "seller_commission_reversal_identity_mismatch";

export class RinovyxDualWalletError extends Error {
  constructor(readonly code: RinovyxDualWalletErrorCode) {
    super(`Invalid RINOVYX dual-wallet event: ${code}`);
    this.name = "RinovyxDualWalletError";
  }
}

const AMOUNT = /^[1-9][0-9]{0,14}$/u;
const NON_NEGATIVE_AMOUNT = /^(?:0|[1-9][0-9]{0,14})$/u;
const IDENTIFIER = /^[^\u0000-\u001f\u007f-\u009f]{1,160}$/u;
const CURRENCY = /^[A-Z]{3}$/u;

function fail(): never { throw new RinovyxDualWalletError("invalid_event"); }
function reservationKey(buyerUserId: string, sellerTenantId: string, orderId: string): string {
  return JSON.stringify([buyerUserId, sellerTenantId, orderId]);
}
function amount(value: string): bigint {
  if (typeof value !== "string" || !AMOUNT.test(value)) fail();
  return BigInt(value);
}
function nonNegativeAmount(value: string): bigint {
  if (typeof value !== "string" || !NON_NEGATIVE_AMOUNT.test(value)) fail();
  return BigInt(value);
}
function validate(event: RinovyxWalletEvent): void {
  if (!IDENTIFIER.test(event.eventId) || !IDENTIFIER.test(event.idempotencyKey) ||
      !CURRENCY.test(event.currencyCode) || !Number.isFinite(Date.parse(event.occurredAt))) fail();
  amount(event.amountMinorUnits);
  if ("buyerUserId" in event && !IDENTIFIER.test(event.buyerUserId)) fail();
  if ("sellerTenantId" in event && !IDENTIFIER.test(event.sellerTenantId)) fail();
  if ("orderId" in event && !IDENTIFIER.test(event.orderId)) fail();
  if (event.type === "buyer_debt_assessed") {
    if (!IDENTIFIER.test(event.caseId)) fail();
    nonNegativeAmount(event.creditAppliedMinorUnits);
  }
  if (event.type === "buyer_debt_settled" && !IDENTIFIER.test(event.settlementReference)) fail();
  if (event.type === "seller_redemption_settled" && !IDENTIFIER.test(event.settlementReference)) fail();
  if (event.type === "seller_commission_reversed" && !IDENTIFIER.test(event.originalAssessmentEventId)) fail();
}

/**
 * Deterministically rebuilds a buyer-global and seller-tenant wallet projection.
 * Cross-party redemption events affect the matching buyer and seller projections
 * independently. Persistence must still enforce balanced double-entry postings,
 * transactionality, RLS, authorization and unique idempotency constraints.
 */
export function rebuildRinovyxDualWalletSnapshot(
  events: readonly RinovyxWalletEvent[],
  buyerUserId: string,
  sellerTenantId: string,
  currencyCode: string
): RinovyxDualWalletSnapshot {
  if (!IDENTIFIER.test(buyerUserId) || !IDENTIFIER.test(sellerTenantId) ||
      !CURRENCY.test(currencyCode) || !Array.isArray(events)) fail();

  let available = 0n, reserved = 0n, buyerDebt = 0n;
  let commissionDebt = 0n, redemptionReceivable = 0n;
  const reservations = new Map<string, bigint>();
  const assessments = new Map<string, { readonly amount: bigint; readonly sellerTenantId: string; readonly orderId: string }>();
  const assessmentOrders = new Set<string>();
  const reversals = new Map<string, bigint>();
  const redeemedByOrder = new Map<string, bigint>();
  const settledByOrder = new Map<string, bigint>();
  const eventIds = new Set<string>(), idempotencyKeys = new Set<string>();
  let lastEventId: string | null = null;
  let lastOccurredAt = Number.NEGATIVE_INFINITY;

  for (const event of events) {
    validate(event);
    const occurredAt = Date.parse(event.occurredAt);
    if (occurredAt < lastOccurredAt) fail();
    lastOccurredAt = occurredAt;
    if (eventIds.has(event.eventId)) throw new RinovyxDualWalletError("duplicate_event_id");
    if (idempotencyKeys.has(event.idempotencyKey)) throw new RinovyxDualWalletError("duplicate_idempotency_key");
    eventIds.add(event.eventId); idempotencyKeys.add(event.idempotencyKey);
    if (event.currencyCode !== currencyCode) throw new RinovyxDualWalletError("currency_mismatch");
    const value = amount(event.amountMinorUnits);
    const belongsToBuyer = "buyerUserId" in event && event.buyerUserId === buyerUserId;
    const belongsToSeller = "sellerTenantId" in event && event.sellerTenantId === sellerTenantId;

    switch (event.type) {
      case "buyer_credit_granted":
        if (belongsToBuyer) {
          if (event.source !== "rinovyx") fail();
          available += value;
        }
        break;
      case "buyer_credit_reserved": {
        const key = reservationKey(event.buyerUserId, event.sellerTenantId, event.orderId);
        if (belongsToBuyer && available < value) throw new RinovyxDualWalletError("buyer_credit_insufficient");
        reservations.set(key, (reservations.get(key) ?? 0n) + value);
        if (belongsToBuyer) { available -= value; reserved += value; }
        break;
      }
      case "buyer_credit_redeemed": {
        const key = reservationKey(event.buyerUserId, event.sellerTenantId, event.orderId);
        const orderReserved = reservations.get(key) ?? 0n;
        if (orderReserved < value) throw new RinovyxDualWalletError("buyer_credit_reservation_insufficient");
        reservations.set(key, orderReserved - value);
        if (belongsToBuyer) reserved -= value;
        if (belongsToSeller) {
          redemptionReceivable += value;
          redeemedByOrder.set(event.orderId, (redeemedByOrder.get(event.orderId) ?? 0n) + value);
        }
        break;
      }
      case "buyer_credit_released": {
        const key = reservationKey(event.buyerUserId, event.sellerTenantId, event.orderId);
        const orderReserved = reservations.get(key) ?? 0n;
        if (orderReserved < value) throw new RinovyxDualWalletError("buyer_credit_reservation_insufficient");
        reservations.set(key, orderReserved - value);
        if (belongsToBuyer) { reserved -= value; available += value; }
        break;
      }
      case "buyer_debt_assessed":
        if (belongsToBuyer) {
          const applied = nonNegativeAmount(event.creditAppliedMinorUnits);
          if (applied > value) throw new RinovyxDualWalletError("buyer_debt_credit_application_exceeds_debt");
          if (available < applied) throw new RinovyxDualWalletError("buyer_credit_insufficient");
          available -= applied; buyerDebt += value - applied;
        }
        break;
      case "buyer_debt_settled":
        if (belongsToBuyer) {
          if (buyerDebt < value) throw new RinovyxDualWalletError("buyer_debt_settlement_exceeds_balance");
          buyerDebt -= value;
        }
        break;
      case "seller_commission_assessed":
        if (belongsToSeller) {
          const orderKey = JSON.stringify([event.sellerTenantId, event.orderId]);
          if (assessmentOrders.has(orderKey)) throw new RinovyxDualWalletError("seller_commission_assessment_duplicate");
          assessmentOrders.add(orderKey);
          assessments.set(event.eventId, { amount: value, sellerTenantId: event.sellerTenantId, orderId: event.orderId });
          commissionDebt += value;
        }
        break;
      case "seller_commission_reversed":
        if (belongsToSeller) {
          const original = assessments.get(event.originalAssessmentEventId);
          if (original === undefined) throw new RinovyxDualWalletError("original_commission_assessment_not_found");
          if (original.sellerTenantId !== event.sellerTenantId || original.orderId !== event.orderId) {
            throw new RinovyxDualWalletError("seller_commission_reversal_identity_mismatch");
          }
          const reversed = reversals.get(event.originalAssessmentEventId) ?? 0n;
          if (reversed + value > original.amount || commissionDebt < value) {
            throw new RinovyxDualWalletError("seller_commission_reversal_exceeds_assessment");
          }
          reversals.set(event.originalAssessmentEventId, reversed + value);
          commissionDebt -= value;
        }
        break;
      case "seller_redemption_settled":
        if (belongsToSeller) {
          const redeemed = redeemedByOrder.get(event.orderId) ?? 0n;
          const settled = settledByOrder.get(event.orderId) ?? 0n;
          if (settled + value > redeemed || redemptionReceivable < value) {
            throw new RinovyxDualWalletError("seller_redemption_settlement_exceeds_receivable");
          }
          settledByOrder.set(event.orderId, settled + value);
          redemptionReceivable -= value;
        }
        break;
    }
    if (belongsToBuyer || belongsToSeller) lastEventId = event.eventId;
  }

  return Object.freeze({
    buyerUserId, sellerTenantId, currencyCode,
    buyerCreditAvailableMinorUnits: available.toString(),
    buyerCreditReservedMinorUnits: reserved.toString(),
    buyerAssessedDebtMinorUnits: buyerDebt.toString(),
    sellerCommissionDebtMinorUnits: commissionDebt.toString(),
    sellerCreditRedemptionReceivableMinorUnits: redemptionReceivable.toString(),
    newOrdersBlocked: buyerDebt > available,
    lastEventId
  });
}
