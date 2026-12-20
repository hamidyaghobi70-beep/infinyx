const BASIS_POINTS_DENOMINATOR = 10_000n;
const MAX_RATE_BASIS_POINTS = 9_999;

/**
 * Calculate the buyer-facing order deposit using integer minor currency units.
 *
 * Rates are stored as basis points (800 = 8%). The deposit is rounded
 * half-up to the nearest minor currency unit so the calculation is stable
 * across runtimes and never depends on floating-point arithmetic.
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
      rateBasisPoints < 1 ||
      rateBasisPoints > MAX_RATE_BASIS_POINTS) {
    throw new RangeError("Deposit rate must be between 1 and 9999 basis points.");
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
