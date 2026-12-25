/**
 * RINOVYX commission calculation primitive.
 *
 * A rate must be supplied explicitly from an approved, versioned policy.
 * This module does not select a business rate, establish attribution, verify
 * payment, approve an assessment, post a ledger entry, collect money or settle.
 */
export const MAX_RINOVYX_COMMISSION_RATE_BPS = 10_000;

/** Founder-approved invariant V1 rate for every current and future category. */
export const RINOVYX_V1_COMMISSION_RATE_BPS = 700;

export function calculateRinovyxV1CommissionMinorUnits(commissionBasisMinorUnits: bigint): bigint {
  return calculateRinovyxCommissionMinorUnits(commissionBasisMinorUnits, RINOVYX_V1_COMMISSION_RATE_BPS);
}

/**
 * Calculate commission in the order currency's integer minor units.
 * The caller must supply the already-verified commission basis.
 * Rounds once, per order, using half-up to the nearest minor unit.
 */
export function calculateRinovyxCommissionMinorUnits(
  commissionBasisMinorUnits: bigint,
  rateBps: number
): bigint {
  if (commissionBasisMinorUnits < 0n) {
    throw new RangeError("Commission basis cannot be negative.");
  }
  if (!Number.isSafeInteger(rateBps) || rateBps < 0 ||
      rateBps > MAX_RINOVYX_COMMISSION_RATE_BPS) {
    throw new RangeError("Commission rate must be an integer from 0 to 10000 basis points.");
  }

  const numerator = commissionBasisMinorUnits * BigInt(rateBps);
  return (numerator + 5_000n) / 10_000n;
}

export interface RinovyxCategoryCommissionItemInput {
  readonly itemId: string;
  readonly commissionBasisMinorUnits: bigint;
  readonly rateBps: number;
}

export interface RinovyxCategoryCommissionItemResult {
  readonly itemId: string;
  readonly commissionNumerator: bigint;
  readonly commissionMinorUnits: bigint;
}

/**
 * Calculates mixed category rates with one half-up rounding at order level.
 * The rounded order total is allocated to items by largest remainder; ties
 * are resolved by ascending immutable order-item ID for deterministic output.
 */
export function allocateRinovyxCategoryCommissionMinorUnits(
  items: readonly RinovyxCategoryCommissionItemInput[]
): {
  readonly commissionBasisMinorUnits: bigint;
  readonly commissionMinorUnits: bigint;
  readonly items: readonly RinovyxCategoryCommissionItemResult[];
} {
  if (!Array.isArray(items) || items.length < 1) {
    throw new RangeError("At least one category commission item is required.");
  }
  const seen = new Set<string>();
  const computed = items.map(item => {
    if (!item || typeof item.itemId !== "string" || !item.itemId.trim() ||
        seen.has(item.itemId) || item.commissionBasisMinorUnits < 0n ||
        !Number.isSafeInteger(item.rateBps) || item.rateBps < 0 ||
        item.rateBps > MAX_RINOVYX_COMMISSION_RATE_BPS) {
      throw new RangeError("Invalid category commission item.");
    }
    seen.add(item.itemId);
    const numerator = item.commissionBasisMinorUnits * BigInt(item.rateBps);
    return {
      itemId: item.itemId,
      commissionBasisMinorUnits: item.commissionBasisMinorUnits,
      commissionNumerator: numerator,
      baseCommissionMinorUnits: numerator / 10_000n,
      remainder: numerator % 10_000n
    };
  });
  const commissionBasisMinorUnits = computed.reduce((total, item) => total + item.commissionBasisMinorUnits, 0n);
  const totalNumerator = computed.reduce((total, item) => total + item.commissionNumerator, 0n);
  const commissionMinorUnits = (totalNumerator + 5_000n) / 10_000n;
  const baseTotal = computed.reduce((total, item) => total + item.baseCommissionMinorUnits, 0n);
  const extraUnits = Number(commissionMinorUnits - baseTotal);
  const ranked = [...computed].sort((a, b) =>
    a.remainder === b.remainder
      ? (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0)
      : (a.remainder > b.remainder ? -1 : 1)
  );
  const receivesExtra = new Set(ranked.slice(0, extraUnits).map(item => item.itemId));
  return {
    commissionBasisMinorUnits,
    commissionMinorUnits,
    items: computed.map(item => ({
      itemId: item.itemId,
      commissionNumerator: item.commissionNumerator,
      commissionMinorUnits: item.baseCommissionMinorUnits + (receivesExtra.has(item.itemId) ? 1n : 0n)
    }))
  };
}
