/**
 * Pure RINOVYX daily settlement policy calculations.
 *
 * This module performs no suspension, scheduling, database write or service
 * restriction. Runtime suspension enforcement is disabled. The interval and
 * reactivation predicates are retained as calculations for a future,
 * separately approved and independently reviewed finance workflow.
 *
 * Calendar-day grouping uses Asia/Tehran.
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


function validSettlementDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Resolve the instant corresponding to 00:00 at the end of a Tehran day. */
export function getRinovyxSettlementCutoff(settlementDate: string): Date {
  if (!validSettlementDate(settlementDate)) {
    throw new TypeError("A valid YYYY-MM-DD settlement date is required.");
  }
  const [year, month, day] = settlementDate.split("-").map(Number);
  const next = new Date(Date.UTC(year!, month! - 1, day! + 1));
  const nextDay = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
  const [nextYear, nextMonth, nextDate] = nextDay.split("-").map(Number);
  const targetAsUtc = Date.UTC(nextYear!, nextMonth! - 1, nextDate!);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: RINOVYX_SETTLEMENT_TIME_ZONE,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  });
  let candidate = targetAsUtc;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Map(formatter.formatToParts(new Date(candidate)).map(part => [part.type, part.value]));
    const localAsUtc = Date.UTC(
      Number(parts.get("year")), Number(parts.get("month")) - 1, Number(parts.get("day")),
      Number(parts.get("hour")), Number(parts.get("minute")), Number(parts.get("second"))
    );
    candidate = targetAsUtc - (localAsUtc - candidate);
  }
  return new Date(candidate);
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
