const BASIS_POINTS_DENOMINATOR = 10_000n;
const V1_RATE_BASIS_POINTS = 700;

/**
 * Calculate the buyer-paid RINOVYX order-service fee using integer minor currency units.
 *
 * The legacy function name is retained for compatibility with the current database/API
 * snapshot fields; buyer-facing terms call this amount a RINOVYX service fee, never a deposit.
 * V1 uses one immutable rate: 700 basis points (7%). The amount is rounded
 * half-up to the nearest minor currency unit. Multi-line orders must calculate
 * the rate once on the aggregate merchandise subtotal and allocate the result
 * cumulatively in the database; this helper is for a single amount only.
 */
export function calculateRinovyxDeposit(
  productPriceMinorUnits: string,
  rateBasisPoints: number
): {
  readonly depositMinorUnits: string;
  readonly remainingMinorUnits: string;
  readonly rateBasisPoints: number;
} {
  if (!/^[1-9][0-9]{0,14}$/u.test(productPriceMinorUnits)) {
    throw new RangeError("Product price must be a positive minor-unit integer.");
  }
  if (!Number.isSafeInteger(rateBasisPoints) ||
      rateBasisPoints !== V1_RATE_BASIS_POINTS) {
    throw new RangeError("RINOVYX V1 deposit rate must be exactly 700 basis points (7%).");
  }

  const price = BigInt(productPriceMinorUnits);
  const rate = BigInt(rateBasisPoints);
  const deposit = (price * rate + BASIS_POINTS_DENOMINATOR / 2n) /
    BASIS_POINTS_DENOMINATOR;

  if (deposit < 1n || deposit >= price) {
    throw new RangeError("Calculated deposit is outside the permitted product-price range.");
  }

  return {
    depositMinorUnits: deposit.toString(),
    remainingMinorUnits: (price - deposit).toString(),
    rateBasisPoints
  };
}
