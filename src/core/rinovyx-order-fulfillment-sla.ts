export const RINOVYX_MAX_FULFILLMENT_HOURS = 72;
export const RINOVYX_MAX_FULFILLMENT_MS = RINOVYX_MAX_FULFILLMENT_HOURS * 60 * 60 * 1000;

/** The 72-hour ceiling starts when the seller accepts the paid order. */
export function calculateRinovyxFulfillmentDeadline(acceptedAt: Date | string): Date {
  const acceptedAtDate = acceptedAt instanceof Date ? new Date(acceptedAt.getTime()) : new Date(acceptedAt);
  if (!Number.isFinite(acceptedAtDate.getTime())) {
    throw new RangeError("Seller acceptance timestamp must be a valid date.");
  }
  return new Date(acceptedAtDate.getTime() + RINOVYX_MAX_FULFILLMENT_MS);
}

export function isRinovyxFulfillmentOverdue(
  acceptedAt: Date | string,
  now: Date | string = new Date()
): boolean {
  const deadline = calculateRinovyxFulfillmentDeadline(acceptedAt);
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) {
    throw new RangeError("Current timestamp must be a valid date.");
  }
  return nowDate.getTime() > deadline.getTime();
}
