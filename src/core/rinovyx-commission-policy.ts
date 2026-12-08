/**
 * RINOVYX first-release commission policy primitives.
 *
 * The 5% default is a calculation input only. This module does not establish
 * attribution, verify payment, approve an assessment, post a ledger entry,
 * create a payable, collect money or execute settlement.
 */
export const DEFAULT_RINOVYX_COMMISSION_RATE_BPS = 500;
export const MAX_RINOVYX_COMMISSION_RATE_BPS = 10_000;

/**
 * Calculate commission in the order currency's integer minor units.
 * The caller must supply the already-verified eligible net merchandise basis.
 * Rounds once, per order, using half-up to the nearest minor unit.
 */
export function calculateRinovyxCommissionMinorUnits(
  eligibleNetMerchandiseMinorUnits: bigint,
  rateBps = DEFAULT_RINOVYX_COMMISSION_RATE_BPS
): bigint {
  if (eligibleNetMerchandiseMinorUnits < 0n) {
    throw new RangeError("Eligible net merchandise amount cannot be negative.");
  }
  if (!Number.isSafeInteger(rateBps) || rateBps < 0 ||
      rateBps > MAX_RINOVYX_COMMISSION_RATE_BPS) {
    throw new RangeError("Commission rate must be an integer from 0 to 10000 basis points.");
  }

  const numerator = eligibleNetMerchandiseMinorUnits * BigInt(rateBps);
  return (numerator + 5_000n) / 10_000n;
}
