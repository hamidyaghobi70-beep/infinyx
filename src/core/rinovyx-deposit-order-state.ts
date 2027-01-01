export type RinovyxDepositOrderStatus =
  | "awaiting_deposit_verification"
  | "confirmed"
  | "seller_accepted"
  | "preparing"
  | "ready_for_delivery"
  | "dispatched"
  | "delivered"
  | "cancelled"
  | "returned";

export type RinovyxDepositPaymentStatus =
  | "deposit_due"
  | "payment_reported"
  | "deposit_verified"
  | "refund_pending"
  | "refund_in_progress"
  | "refunded"
  | "reconciliation_exception";

export interface RinovyxDepositOrderState {
  readonly orderStatus: RinovyxDepositOrderStatus;
  readonly paymentStatus: RinovyxDepositPaymentStatus;
}

export type RinovyxDepositOrderEvent =
  | "payment_reported"
  | "payment_verified"
  | "payment_verification_failed"
  | "payment_verified_after_reconciliation"
  | "payment_reconciliation_cleared_unpaid"
  | "seller_accepted"
  | "seller_rejected"
  | "preparation_started"
  | "ready_for_delivery"
  | "dispatched"
  | "delivered"
  | "seller_cancelled"
  | "return_approved"
  | "refund_started"
  | "refund_completed";

export class RinovyxInvalidDepositOrderTransitionError extends Error {
  constructor(event: RinovyxDepositOrderEvent, state: RinovyxDepositOrderState) {
    super(`Event ${event} is not valid for order ${state.orderStatus} / payment ${state.paymentStatus}.`);
    this.name = "RinovyxInvalidDepositOrderTransitionError";
  }
}

/**
 * Historical buyer-paid deposit order-state projection retained for unit tests.
 * It does not define the January 2027 order, seller-commission, buyer-credit or
 * dual-wallet state machine and has no current-main production caller. Preserve
 * for historical compatibility evidence; do not wire into active order routes.
 */
export function transitionRinovyxDepositOrder(
  state: RinovyxDepositOrderState,
  event: RinovyxDepositOrderEvent
): RinovyxDepositOrderState {
  const { orderStatus, paymentStatus } = state;

  switch (event) {
    case "payment_reported":
      if (orderStatus === "awaiting_deposit_verification" && paymentStatus === "deposit_due") {
        return { orderStatus, paymentStatus: "payment_reported" };
      }
      break;
    case "payment_verified":
      if (orderStatus === "awaiting_deposit_verification" && paymentStatus === "payment_reported") {
        return { orderStatus: "confirmed", paymentStatus: "deposit_verified" };
      }
      break;
    case "payment_verification_failed":
      if (orderStatus === "awaiting_deposit_verification" && paymentStatus === "payment_reported") {
        return { orderStatus, paymentStatus: "reconciliation_exception" };
      }
      break;
    case "payment_verified_after_reconciliation":
      if (orderStatus === "awaiting_deposit_verification" && paymentStatus === "reconciliation_exception") {
        return { orderStatus: "confirmed", paymentStatus: "deposit_verified" };
      }
      break;
    case "payment_reconciliation_cleared_unpaid":
      if (orderStatus === "awaiting_deposit_verification" && paymentStatus === "reconciliation_exception") {
        return { orderStatus, paymentStatus: "deposit_due" };
      }
      break;
    case "seller_accepted":
      if (orderStatus === "confirmed" && paymentStatus === "deposit_verified") {
        return { orderStatus: "seller_accepted", paymentStatus };
      }
      break;
    case "seller_rejected":
    case "seller_cancelled":
      if (new Set<RinovyxDepositOrderStatus>(["confirmed", "seller_accepted", "preparing", "ready_for_delivery"]).has(orderStatus) &&
          paymentStatus === "deposit_verified") {
        return { orderStatus: "cancelled", paymentStatus: "refund_pending" };
      }
      break;
    case "preparation_started":
      if (orderStatus === "seller_accepted" && paymentStatus === "deposit_verified") {
        return { orderStatus: "preparing", paymentStatus };
      }
      break;
    case "ready_for_delivery":
      if (orderStatus === "preparing" && paymentStatus === "deposit_verified") {
        return { orderStatus: "ready_for_delivery", paymentStatus };
      }
      break;
    case "dispatched":
      if (new Set<RinovyxDepositOrderStatus>(["preparing", "ready_for_delivery"]).has(orderStatus) && paymentStatus === "deposit_verified") {
        return { orderStatus: "dispatched", paymentStatus };
      }
      break;
    case "delivered":
      if (new Set<RinovyxDepositOrderStatus>(["ready_for_delivery", "dispatched"]).has(orderStatus) && paymentStatus === "deposit_verified") {
        return { orderStatus: "delivered", paymentStatus };
      }
      break;
    case "return_approved":
      if (orderStatus === "delivered" && paymentStatus === "deposit_verified") {
        return { orderStatus: "returned", paymentStatus: "refund_pending" };
      }
      break;
    case "refund_started":
      if ((orderStatus === "cancelled" || orderStatus === "returned") && paymentStatus === "refund_pending") {
        return { orderStatus, paymentStatus: "refund_in_progress" };
      }
      break;
    case "refund_completed":
      if ((orderStatus === "cancelled" || orderStatus === "returned") && paymentStatus === "refund_in_progress") {
        return { orderStatus, paymentStatus: "refunded" };
      }
      break;
  }

  throw new RinovyxInvalidDepositOrderTransitionError(event, state);
}

/** Seller contact is disclosed only after seller acceptance, for this order. */
export function canRevealRinovyxSellerContact(orderStatus: RinovyxDepositOrderStatus): boolean {
  return new Set<RinovyxDepositOrderStatus>(["seller_accepted", "preparing", "ready_for_delivery", "dispatched", "delivered"]).has(orderStatus);
}
