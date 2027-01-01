const BASIS_POINTS_DENOMINATOR = 10_000n;
const V1_RATE_BASIS_POINTS = 700;

/**
 * Historical buyer-paid deposit/service-fee calculation retained for unit tests.
 * The December 2026 700-bps buyer-paid model is superseded by the January 2027
 * seller-paid 7% commission on final discounted merchandise value. Current main
 * has no production caller for this helper. Its half-up rounding is technical
 * history, not an approved rounding rule for the new seller commission.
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
