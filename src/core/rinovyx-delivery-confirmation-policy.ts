/**
 * Historical two-hour seller-notice/buyer-response policy retained for unit
 * tests only. The January 2027 product decision removes the RINOVYX-managed
 * two-hour delivery deadline; migration 132 retires the current-main database
 * workflow. No production command or worker imports this pure policy module.
 * Statutory consumer rights remain independent and are not represented here.
 */
export const RINOVYX_BUYER_DELIVERY_RESPONSE_WINDOW_MS = 2 * 60 * 60 * 1000;

export type RinovyxDeliveryReviewState =
  | "awaiting_buyer"
  | "buyer_confirmed"
  | "objection_open"
  | "auto_confirmed"
  | "resolved"
  | "late_objection";

export type RinovyxDeliveryBuyerAction = "confirm_receipt" | "object_delivery";

export interface RinovyxDeliveryNoticeWindow {
  readonly noticedAtEpochMs: number;
  readonly deadlineAtEpochMs: number;
}

export type RinovyxDeliveryResponseDecision =
  | { readonly kind: "buyer_confirmed"; readonly nextState: "buyer_confirmed" }
  | { readonly kind: "objection_open"; readonly nextState: "objection_open"; readonly financialHold: true }
  | { readonly kind: "late_objection"; readonly nextState: "late_objection"; readonly financialHold: true }
  | { readonly kind: "window_closed"; readonly nextState: "auto_confirmed" };

function validDate(value: Date, label: string): void {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new TypeError(`${label} must be a valid Date.`);
  }
}

/** Calculate the immutable two-hour deadline from a server-recorded notice. */
export function createRinovyxDeliveryNoticeWindow(noticedAt: Date): RinovyxDeliveryNoticeWindow {
  validDate(noticedAt, "noticedAt");
  const noticedAtEpochMs = noticedAt.getTime();
  const deadlineAtEpochMs = noticedAtEpochMs + RINOVYX_BUYER_DELIVERY_RESPONSE_WINDOW_MS;
  if (!Number.isSafeInteger(deadlineAtEpochMs) || !Number.isFinite(new Date(deadlineAtEpochMs).getTime())) {
    throw new RangeError("The delivery response deadline is outside the supported timestamp range.");
  }
  return Object.freeze({ noticedAtEpochMs, deadlineAtEpochMs });
}

/**
 * Decide a buyer command against the persisted notice deadline.
 * At the exact deadline the response window is closed; callers must serialize
 * this decision with the deadline worker under the same order-row lock.
 */
export function decideRinovyxDeliveryBuyerResponse(input: {
  readonly state: RinovyxDeliveryReviewState;
  readonly action: RinovyxDeliveryBuyerAction;
  readonly now: Date;
  readonly deadlineAt: Date;
}): RinovyxDeliveryResponseDecision {
  validDate(input.now, "now");
  validDate(input.deadlineAt, "deadlineAt");
  if (input.state !== "awaiting_buyer") {
    throw new Error("A buyer response is only valid while delivery confirmation is pending.");
  }
  if (input.action !== "confirm_receipt" && input.action !== "object_delivery") {
    throw new TypeError("Unsupported buyer delivery action.");
  }
  if (input.now.getTime() >= input.deadlineAt.getTime()) {
    return Object.freeze({
      kind: "window_closed",
      nextState: "auto_confirmed"
    });
  }
  if (input.action === "confirm_receipt") {
    return Object.freeze({ kind: "buyer_confirmed", nextState: "buyer_confirmed" });
  }
  if (input.action === "object_delivery") {
    return Object.freeze({ kind: "objection_open", nextState: "objection_open", financialHold: true });
  }
  throw new TypeError("Unsupported buyer delivery action.");
}

/** A late objection is preserved and held for policy review, never discarded. */
export function recordRinovyxLateDeliveryObjection(input: {
  readonly state: RinovyxDeliveryReviewState;
  readonly now: Date;
  readonly deadlineAt: Date;
}): RinovyxDeliveryResponseDecision {
  validDate(input.now, "now");
  validDate(input.deadlineAt, "deadlineAt");
  if (input.state !== "auto_confirmed") {
    throw new Error("Late objections can only follow operational auto-confirmation.");
  }
  if (input.now.getTime() < input.deadlineAt.getTime()) {
    throw new Error("The buyer response window has not closed.");
  }
  return Object.freeze({ kind: "late_objection", nextState: "late_objection", financialHold: true });
}

/** Only an authorized, audited resolution command may call this transition. */
export function resolveRinovyxDeliveryObjection(state: RinovyxDeliveryReviewState): "resolved" {
  if (state !== "objection_open" && state !== "late_objection") {
    throw new Error("Only an open delivery objection can be resolved.");
  }
  return "resolved";
}
