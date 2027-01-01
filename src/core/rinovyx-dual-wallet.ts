export type RinovyxWalletEvent =
  | { readonly type: "buyer_credit_granted"; readonly eventId: string; readonly idempotencyKey: string; readonly buyerUserId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly source: "rinovyx"; readonly sourceReference: string; readonly occurredAt: string }
  | { readonly type: "buyer_credit_reserved"; readonly eventId: string; readonly idempotencyKey: string; readonly reservationId: string; readonly buyerUserId: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly occurredAt: string }
  | { readonly type: "buyer_credit_redeemed"; readonly eventId: string; readonly idempotencyKey: string; readonly reservationId: string; readonly buyerUserId: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly occurredAt: string }
  | { readonly type: "buyer_credit_released"; readonly eventId: string; readonly idempotencyKey: string; readonly reservationId: string; readonly buyerUserId: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly occurredAt: string }
  | { readonly type: "buyer_debt_assessed"; readonly eventId: string; readonly idempotencyKey: string; readonly buyerUserId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly creditAppliedMinorUnits: string; readonly caseId: string; readonly occurredAt: string }
  | { readonly type: "buyer_debt_settled"; readonly eventId: string; readonly idempotencyKey: string; readonly buyerUserId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly settlementReference: string; readonly occurredAt: string }
  | { readonly type: "seller_commission_assessed"; readonly eventId: string; readonly idempotencyKey: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly occurredAt: string }
  | { readonly type: "seller_commission_reversed"; readonly eventId: string; readonly idempotencyKey: string; readonly sellerTenantId: string; readonly orderId: string; readonly currencyCode: string; readonly amountMinorUnits: string; readonly originalAssessmentEventId: string; readonly reversalReference: string; readonly occurredAt: string }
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
  | "seller_redemption_settlement_exceeds_receivable" | "original_commission_assessment_not_found"
  | "seller_commission_assessment_duplicate" | "seller_commission_reversal_identity_mismatch"
  | "duplicate_grant_source" | "duplicate_reservation" | "reservation_not_found"
  | "reservation_identity_mismatch" | "duplicate_buyer_debt_case"
  | "duplicate_buyer_debt_settlement" | "duplicate_seller_redemption_settlement"
  | "duplicate_commission_reversal";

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
function amount(value: string): bigint {
  if (typeof value !== "string" || !AMOUNT.test(value)) fail();
  return BigInt(value);
}
function nonNegativeAmount(value: string): bigint {
  if (typeof value !== "string" || !NON_NEGATIVE_AMOUNT.test(value)) fail();
  return BigInt(value);
}
function validate(event: RinovyxWalletEvent): void {
  if (event === null || typeof event !== "object" || Array.isArray(event)) fail();
  const eventTypes = new Set([
    "buyer_credit_granted", "buyer_credit_reserved", "buyer_credit_redeemed",
    "buyer_credit_released", "buyer_debt_assessed", "buyer_debt_settled",
    "seller_commission_assessed", "seller_commission_reversed", "seller_redemption_settled"
  ]);
  if (typeof event.type !== "string" || !eventTypes.has(event.type)) fail();
  if (typeof event.eventId !== "string" || typeof event.idempotencyKey !== "string" ||
      typeof event.currencyCode !== "string" || typeof event.occurredAt !== "string" ||
      !IDENTIFIER.test(event.eventId) || !IDENTIFIER.test(event.idempotencyKey) ||
      !CURRENCY.test(event.currencyCode) || !Number.isFinite(Date.parse(event.occurredAt))) fail();
  amount(event.amountMinorUnits);
  if ("buyerUserId" in event && (typeof event.buyerUserId !== "string" || !IDENTIFIER.test(event.buyerUserId))) fail();
  if ("sellerTenantId" in event && (typeof event.sellerTenantId !== "string" || !IDENTIFIER.test(event.sellerTenantId))) fail();
  if ("orderId" in event && (typeof event.orderId !== "string" || !IDENTIFIER.test(event.orderId))) fail();
  if (event.type === "buyer_credit_granted" && (event.source !== "rinovyx" || typeof event.sourceReference !== "string" || !IDENTIFIER.test(event.sourceReference))) fail();
  if (event.type === "buyer_credit_reserved" || event.type === "buyer_credit_redeemed" ||
      event.type === "buyer_credit_released") {
    if (typeof event.reservationId !== "string" || !IDENTIFIER.test(event.reservationId)) fail();
  }
  if (event.type === "buyer_debt_assessed") {
    if (typeof event.caseId !== "string" || !IDENTIFIER.test(event.caseId)) fail();
    nonNegativeAmount(event.creditAppliedMinorUnits);
  }
  if (event.type === "buyer_debt_settled" && (typeof event.settlementReference !== "string" || !IDENTIFIER.test(event.settlementReference))) fail();
  if (event.type === "seller_redemption_settled" && (typeof event.settlementReference !== "string" || !IDENTIFIER.test(event.settlementReference))) fail();
  if (event.type === "seller_commission_reversed" &&
      (typeof event.originalAssessmentEventId !== "string" || typeof event.reversalReference !== "string" ||
       !IDENTIFIER.test(event.originalAssessmentEventId) || !IDENTIFIER.test(event.reversalReference))) fail();
}

interface ReservationState {
  readonly buyerUserId: string;
  readonly sellerTenantId: string;
  readonly orderId: string;
  remaining: bigint;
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
  const reservations = new Map<string, ReservationState>();
  const assessments = new Map<string, { readonly amount: bigint; readonly sellerTenantId: string; readonly orderId: string }>();
  const assessmentOrders = new Set<string>();
  const reversals = new Map<string, bigint>();
  const commissionReversalReferences = new Set<string>();
  const redeemedByOrder = new Map<string, bigint>();
  const settledByOrder = new Map<string, bigint>();
  const grantSources = new Set<string>();
  const buyerDebtCases = new Set<string>();
  const buyerDebtSettlementReferences = new Set<string>();
  const sellerRedemptionSettlementReferences = new Set<string>();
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
          const sourceKey = JSON.stringify([event.buyerUserId, event.source, event.sourceReference]);
          if (grantSources.has(sourceKey)) throw new RinovyxDualWalletError("duplicate_grant_source");
          grantSources.add(sourceKey);
          available += value;
        }
        break;
      case "buyer_credit_reserved": {
        if (reservations.has(event.reservationId)) {
          throw new RinovyxDualWalletError("duplicate_reservation");
        }
        if (belongsToBuyer && available < value) throw new RinovyxDualWalletError("buyer_credit_insufficient");
        reservations.set(event.reservationId, {
          buyerUserId: event.buyerUserId,
          sellerTenantId: event.sellerTenantId,
          orderId: event.orderId,
          remaining: value
        });
        if (belongsToBuyer) { available -= value; reserved += value; }
        break;
      }
      case "buyer_credit_redeemed": {
        const reservation = reservations.get(event.reservationId);
        if (!reservation) throw new RinovyxDualWalletError("reservation_not_found");
        if (reservation.buyerUserId !== event.buyerUserId ||
            reservation.sellerTenantId !== event.sellerTenantId ||
            reservation.orderId !== event.orderId) {
          throw new RinovyxDualWalletError("reservation_identity_mismatch");
        }
        if (reservation.remaining < value) {
          throw new RinovyxDualWalletError("buyer_credit_reservation_insufficient");
        }
        reservation.remaining -= value;
        if (belongsToBuyer) reserved -= value;
        if (belongsToSeller) {
          redemptionReceivable += value;
          const orderScopeKey = JSON.stringify([event.sellerTenantId, event.orderId]);
          redeemedByOrder.set(orderScopeKey, (redeemedByOrder.get(orderScopeKey) ?? 0n) + value);
        }
        break;
      }
      case "buyer_credit_released": {
        const reservation = reservations.get(event.reservationId);
        if (!reservation) throw new RinovyxDualWalletError("reservation_not_found");
        if (reservation.buyerUserId !== event.buyerUserId ||
            reservation.sellerTenantId !== event.sellerTenantId ||
            reservation.orderId !== event.orderId) {
          throw new RinovyxDualWalletError("reservation_identity_mismatch");
        }
        if (reservation.remaining < value) {
          throw new RinovyxDualWalletError("buyer_credit_reservation_insufficient");
        }
        reservation.remaining -= value;
        if (belongsToBuyer) { reserved -= value; available += value; }
        break;
      }
      case "buyer_debt_assessed":
        if (belongsToBuyer) {
          const caseKey = JSON.stringify([event.buyerUserId, event.caseId]);
          if (buyerDebtCases.has(caseKey)) throw new RinovyxDualWalletError("duplicate_buyer_debt_case");
          buyerDebtCases.add(caseKey);
          const applied = nonNegativeAmount(event.creditAppliedMinorUnits);
          if (applied > value) throw new RinovyxDualWalletError("buyer_debt_credit_application_exceeds_debt");
          if (available < applied) throw new RinovyxDualWalletError("buyer_credit_insufficient");
          available -= applied; buyerDebt += value - applied;
        }
        break;
      case "buyer_debt_settled":
        if (belongsToBuyer) {
          const settlementKey = JSON.stringify([event.buyerUserId, event.settlementReference]);
          if (buyerDebtSettlementReferences.has(settlementKey)) {
            throw new RinovyxDualWalletError("duplicate_buyer_debt_settlement");
          }
          buyerDebtSettlementReferences.add(settlementKey);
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
          const reversalKey = JSON.stringify([event.sellerTenantId, event.reversalReference]);
          if (commissionReversalReferences.has(reversalKey)) {
            throw new RinovyxDualWalletError("duplicate_commission_reversal");
          }
          commissionReversalReferences.add(reversalKey);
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
          const settlementKey = JSON.stringify([event.sellerTenantId, event.settlementReference]);
          if (sellerRedemptionSettlementReferences.has(settlementKey)) {
            throw new RinovyxDualWalletError("duplicate_seller_redemption_settlement");
          }
          sellerRedemptionSettlementReferences.add(settlementKey);
          const orderScopeKey = JSON.stringify([event.sellerTenantId, event.orderId]);
          const redeemed = redeemedByOrder.get(orderScopeKey) ?? 0n;
          const settled = settledByOrder.get(orderScopeKey) ?? 0n;
          if (settled + value > redeemed || redemptionReceivable < value) {
            throw new RinovyxDualWalletError("seller_redemption_settlement_exceeds_receivable");
          }
          settledByOrder.set(orderScopeKey, settled + value);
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
