export const RINOVYX_MAX_FULFILLMENT_HOURS = 72;
export const RINOVYX_MAX_FULFILLMENT_MS = RINOVYX_MAX_FULFILLMENT_HOURS * 60 * 60 * 1000;

/** The 72-hour ceiling starts when the server records verified deposit approval and exposes the order to the seller. */
export function calculateRinovyxFulfillmentDeadline(depositVerifiedAt: Date | string): Date {
  const acceptedAtDate = depositVerifiedAt instanceof Date ? new Date(depositVerifiedAt.getTime()) : new Date(depositVerifiedAt);
  if (!Number.isFinite(acceptedAtDate.getTime())) {
    throw new RangeError("Verified deposit timestamp must be a valid date.");
  }
  return new Date(acceptedAtDate.getTime() + RINOVYX_MAX_FULFILLMENT_MS);
}

export function isRinovyxFulfillmentOverdue(
  depositVerifiedAt: Date | string,
  now: Date | string = new Date()
): boolean {
  const deadline = calculateRinovyxFulfillmentDeadline(depositVerifiedAt);
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) {
    throw new RangeError("Current timestamp must be a valid date.");
  }
  return nowDate.getTime() > deadline.getTime();
}
