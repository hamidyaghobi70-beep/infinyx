/**
 * Pure RINOVYX daily settlement policy helpers.
 *
 * Calendar-day grouping uses Asia/Tehran. Suspension is a minimum elapsed
 * 24-hour period from the cutoff; payment verification is an independent
 * required condition for reactivation.
 */
export const RINOVYX_SETTLEMENT_TIME_ZONE = "Asia/Tehran";
export const RINOVYX_MINIMUM_SUSPENSION_MS = 24 * 60 * 60 * 1000;

const tehranDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: RINOVYX_SETTLEMENT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

export function getRinovyxSettlementDate(instant: Date): string {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) {
    throw new TypeError("A valid settlement instant is required.");
  }
  const parts = tehranDateFormatter.formatToParts(instant);
  const values = new Map(parts.map(part => [part.type, part.value]));
  const year = values.get("year");
  const month = values.get("month");
  const day = values.get("day");
  if (!year || !month || !day) throw new RangeError("Unable to resolve Asia/Tehran calendar date.");
  return `${year}-${month}-${day}`;
}

export function getRinovyxNextSettlementDate(instant: Date): string {
  const current = getRinovyxSettlementDate(instant);
  const [year, month, day] = current.split("-").map(Number);
  // Calendar arithmetic is performed on a UTC date-only surrogate; this does
  // not assume that Tehran's UTC offset is fixed.
  const next = new Date(Date.UTC(year!, month! - 1, day! + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}

export function getRinovyxMinimumSuspensionUntil(cutoff: Date): Date {
  if (!(cutoff instanceof Date) || Number.isNaN(cutoff.getTime())) {
    throw new TypeError("A valid settlement cutoff is required.");
  }
  return new Date(cutoff.getTime() + RINOVYX_MINIMUM_SUSPENSION_MS);
}

export function canReactivateRinovyxMerchant(input: {
  readonly now: Date;
  readonly minimumSuspensionUntil: Date;
  readonly allUndisputedStatementsVerifiedPaid: boolean;
}): boolean {
  if (!(input.now instanceof Date) || Number.isNaN(input.now.getTime()) ||
      !(input.minimumSuspensionUntil instanceof Date) ||
      Number.isNaN(input.minimumSuspensionUntil.getTime())) {
    throw new TypeError("Valid timestamps are required for reactivation.");
  }
  return input.allUndisputedStatementsVerifiedPaid &&
    input.now.getTime() >= input.minimumSuspensionUntil.getTime();
}
