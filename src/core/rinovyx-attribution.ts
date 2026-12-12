/**
 * RINOVYX first-valid-referral attribution window.
 *
 * This pure domain primitive fixes the policy window at 30 elapsed days.
 * Persistence must create a new immutable record for each independently
 * validated referral; later clicks or visits must never mutate its expiry.
 */
export const RINOVYX_ATTRIBUTION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface RinovyxReferralAttribution {
  readonly attributionId: string;
  readonly tenantId: string;
  readonly customerId: string;
  readonly referralId: string;
  readonly attributedAtEpochMs: number;
  readonly expiresAtEpochMs: number;
}

export interface RinovyxOrderAttributionSnapshot {
  readonly attributionId: string;
  readonly tenantId: string;
  readonly customerId: string;
  readonly referralId: string;
  readonly attributedAtEpochMs: number;
  readonly attributionExpiresAtEpochMs: number;
  readonly orderCreatedAtEpochMs: number;
}

export class RinovyxAttributionError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "RinovyxAttributionError";
  }
}

function validTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && Number.isFinite(new Date(value).getTime());
}

function requiredText(value: string, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 256) {
    throw new RinovyxAttributionError(`INVALID_${field.toUpperCase()}`);
  }
}

/**
 * Call only after the server has verified a new, genuine referral event and
 * resolved the customer identity. Never call for an ordinary repeat visit.
 */
export function createRinovyxReferralAttribution(input: {
  readonly attributionId: string;
  readonly tenantId: string;
  readonly customerId: string;
  readonly referralId: string;
  readonly referredAtEpochMs: number;
}): RinovyxReferralAttribution {
  requiredText(input.attributionId, "attribution_id");
  requiredText(input.tenantId, "tenant_id");
  requiredText(input.customerId, "customer_id");
  requiredText(input.referralId, "referral_id");
  const expiresAtEpochMs = input.referredAtEpochMs + RINOVYX_ATTRIBUTION_WINDOW_MS;
  if (!validTimestamp(input.referredAtEpochMs) || !validTimestamp(expiresAtEpochMs)) {
    throw new RinovyxAttributionError("INVALID_REFERRAL_TIMESTAMP");
  }
  return Object.freeze({
    attributionId: input.attributionId,
    tenantId: input.tenantId,
    customerId: input.customerId,
    referralId: input.referralId,
    attributedAtEpochMs: input.referredAtEpochMs,
    expiresAtEpochMs
  });
}

/** The expiry instant itself is excluded: orderCreatedAt must be < expiresAt. */
export function isRinovyxOrderWithinAttributionWindow(
  attribution: RinovyxReferralAttribution,
  orderCreatedAtEpochMs: number
): boolean {
  if (!attribution || typeof attribution !== "object" ||
      !validTimestamp(attribution.attributedAtEpochMs) ||
      !validTimestamp(attribution.expiresAtEpochMs) ||
      attribution.expiresAtEpochMs !== attribution.attributedAtEpochMs + RINOVYX_ATTRIBUTION_WINDOW_MS) {
    throw new RinovyxAttributionError("INVALID_ATTRIBUTION_RECORD");
  }
  requiredText(attribution.attributionId, "attribution_id");
  requiredText(attribution.tenantId, "tenant_id");
  requiredText(attribution.customerId, "customer_id");
  requiredText(attribution.referralId, "referral_id");
  if (!validTimestamp(orderCreatedAtEpochMs)) {
    throw new RinovyxAttributionError("INVALID_ORDER_TIMESTAMP");
  }
  return orderCreatedAtEpochMs >= attribution.attributedAtEpochMs &&
    orderCreatedAtEpochMs < attribution.expiresAtEpochMs;
}

/**
 * Freeze the referral provenance onto an order at order creation/confirmation.
 * A later fulfillment or settlement does not change this eligibility snapshot.
 */
export function createRinovyxOrderAttributionSnapshot(input: {
  readonly attribution: RinovyxReferralAttribution;
  readonly orderCreatedAtEpochMs: number;
}): RinovyxOrderAttributionSnapshot | null {
  const { attribution, orderCreatedAtEpochMs } = input;
  if (!isRinovyxOrderWithinAttributionWindow(attribution, orderCreatedAtEpochMs)) return null;
  return Object.freeze({
    attributionId: attribution.attributionId,
    tenantId: attribution.tenantId,
    customerId: attribution.customerId,
    referralId: attribution.referralId,
    attributedAtEpochMs: attribution.attributedAtEpochMs,
    attributionExpiresAtEpochMs: attribution.expiresAtEpochMs,
    orderCreatedAtEpochMs
  });
}
