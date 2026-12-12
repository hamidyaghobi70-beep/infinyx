/**
 * Exact AI usage-cost arithmetic.
 *
 * All prices are expressed in currency minor units per million tokens.
 * BigInt is used throughout; callers must not convert monetary values to
 * floating-point numbers.
 */
const TOKENS_PER_MILLION = 1_000_000n;
export const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;

export interface TokenPrice {
  readonly inputMinorUnitsPerMillion: bigint;
  readonly outputMinorUnitsPerMillion: bigint;
}

export interface TokenUsage {
  readonly inputTokens: bigint;
  readonly outputTokens: bigint;
}

function assertNonNegativeBounded(value: bigint, name: string): void {
  if (typeof value !== "bigint" || value < 0n || value > POSTGRES_BIGINT_MAX) {
    throw new RangeError(`${name} is outside the supported non-negative integer range.`);
  }
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

function dimensionCost(tokens: bigint, price: bigint, name: string): bigint {
  assertNonNegativeBounded(tokens, `${name} tokens`);
  assertNonNegativeBounded(price, `${name} price`);
  const cost = ceilDiv(tokens * price, TOKENS_PER_MILLION);
  if (cost > POSTGRES_BIGINT_MAX) throw new RangeError("Calculated AI cost exceeds PostgreSQL bigint capacity.");
  return cost;
}

export function calculateAiUsageCostMinorUnits(usage: TokenUsage, price: TokenPrice): bigint {
  if (!usage || !price) throw new TypeError("Usage and pricing are required.");
  const input = dimensionCost(usage.inputTokens, price.inputMinorUnitsPerMillion, "Input");
  const output = dimensionCost(usage.outputTokens, price.outputMinorUnitsPerMillion, "Output");
  const total = input + output;
  if (total > POSTGRES_BIGINT_MAX) throw new RangeError("Total AI cost exceeds PostgreSQL bigint capacity.");
  return total;
}

export function calculateAiMaximumReservationMinorUnits(
  maximumInputTokens: bigint,
  maximumOutputTokens: bigint,
  price: TokenPrice
): bigint {
  return calculateAiUsageCostMinorUnits(
    { inputTokens: maximumInputTokens, outputTokens: maximumOutputTokens },
    price
  );
}
