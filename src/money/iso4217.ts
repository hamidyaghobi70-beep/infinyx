/**
 * ISO 4217 metadata and exact decimal parsing for Store-scoped money.
 *
 * Currency identifiers and minor-unit digits come from the Node.js ICU/CLDR
 * currency dataset exposed by Intl, rather than a hand-maintained allow-list.
 * Unsupported or ambiguous identifiers fail closed.
 */

export interface CurrencyMetadata {
  readonly code: string;
  readonly minorUnitExponent: number;
}

export class MoneyInputError extends Error {
  constructor() {
    super("Money input is invalid.");
    this.name = "MoneyInputError";
  }
}

const SUPPORTED_CURRENCIES = new Set(Intl.supportedValuesOf("currency"));
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/u;
const MAX_INTEGER_DIGITS = 15;
const MAX_SIGNED_BIGINT = 9_223_372_036_854_775_807n;

export function getCurrencyMetadata(code: string): CurrencyMetadata {
  if (typeof code !== "string" || !CURRENCY_CODE_PATTERN.test(code) ||
      !SUPPORTED_CURRENCIES.has(code)) {
    throw new MoneyInputError();
  }

  let minorUnitExponent: number;
  try {
    minorUnitExponent = new Intl.NumberFormat("en", {
      style: "currency",
      currency: code
    }).resolvedOptions().maximumFractionDigits;
  } catch {
    throw new MoneyInputError();
  }

  if (!Number.isInteger(minorUnitExponent) ||
      minorUnitExponent < 0 || minorUnitExponent > 3) {
    throw new MoneyInputError();
  }

  return Object.freeze({ code, minorUnitExponent });
}

/**
 * Parses a canonical non-negative decimal string into exact integer minor
 * units. Excess precision, excessive integer width and BIGINT overflow are
 * rejected; this function never rounds, clamps or truncates.
 */
export function parseMoneyToMinorUnits(
  amount: string,
  currency: CurrencyMetadata
): bigint {
  if (typeof amount !== "string" ||
      !/^(?:0|[1-9][0-9]{0,14})(?:\.([0-9]+))?$/u.test(amount)) {
    throw new MoneyInputError();
  }

  const [integerPart = "", fractionPart = ""] = amount.split(".");
  if (integerPart.length < 1 || integerPart.length > MAX_INTEGER_DIGITS ||
      fractionPart.length > currency.minorUnitExponent) {
    throw new MoneyInputError();
  }

  const scale = 10n ** BigInt(currency.minorUnitExponent);
  const fraction = currency.minorUnitExponent === 0
    ? 0n
    : BigInt((fractionPart + "0".repeat(currency.minorUnitExponent)).slice(0, currency.minorUnitExponent));
  const minorUnits = BigInt(integerPart) * scale + fraction;

  if (minorUnits > MAX_SIGNED_BIGINT) throw new MoneyInputError();
  return minorUnits;
}

export function formatMinorUnitsAsDecimal(
  minorUnits: bigint,
  currency: CurrencyMetadata
): string {
  if (typeof minorUnits !== "bigint" || minorUnits < 0n ||
      minorUnits > MAX_SIGNED_BIGINT) {
    throw new MoneyInputError();
  }
  if (currency.minorUnitExponent === 0) return minorUnits.toString();

  const scale = 10n ** BigInt(currency.minorUnitExponent);
  const integerPart = (minorUnits / scale).toString();
  const fractionPart = (minorUnits % scale)
    .toString()
    .padStart(currency.minorUnitExponent, "0");
  return integerPart + "." + fractionPart;
}
