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

function requireCurrencyMetadata(currency: CurrencyMetadata): CurrencyMetadata {
  if (!currency || typeof currency !== "object") throw new MoneyInputError();
  const authoritative = getCurrencyMetadata(currency.code);
  if (currency.minorUnitExponent !== authoritative.minorUnitExponent) {
    throw new MoneyInputError();
  }
  return authoritative;
}

export function getCurrencyMetadata(code: string): CurrencyMetadata {
  if (typeof code !== "string" || !CURRENCY_CODE_PATTERN.test(code) ||
      !SUPPORTED_CURRENCIES.has(code)) {
    throw new MoneyInputError();
  }

  let minorUnitExponent: number;
  try {
    const resolved = new Intl.NumberFormat("en", {
      style: "currency",
      currency: code
    }).resolvedOptions().maximumFractionDigits;
    if (typeof resolved !== "number") throw new MoneyInputError();
    minorUnitExponent = resolved;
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
  const verifiedCurrency = requireCurrencyMetadata(currency);
  if (typeof amount !== "string" ||
      !/^(?:0|[1-9][0-9]{0,14})(?:\.([0-9]+))?$/u.test(amount)) {
    throw new MoneyInputError();
  }

  const [integerPart = "", fractionPart = ""] = amount.split(".");
  if (integerPart.length < 1 || integerPart.length > MAX_INTEGER_DIGITS ||
      fractionPart.length > verifiedCurrency.minorUnitExponent) {
    throw new MoneyInputError();
  }

  const scale = 10n ** BigInt(verifiedCurrency.minorUnitExponent);
  const fraction = verifiedCurrency.minorUnitExponent === 0
    ? 0n
    : BigInt((fractionPart + "0".repeat(verifiedCurrency.minorUnitExponent)).slice(0, verifiedCurrency.minorUnitExponent));
  const minorUnits = BigInt(integerPart) * scale + fraction;

  if (minorUnits > MAX_SIGNED_BIGINT) throw new MoneyInputError();
  return minorUnits;
}

export function formatMinorUnitsAsDecimal(
  minorUnits: bigint,
  currency: CurrencyMetadata
): string {
  const verifiedCurrency = requireCurrencyMetadata(currency);
  if (typeof minorUnits !== "bigint" || minorUnits < 0n ||
      minorUnits > MAX_SIGNED_BIGINT) {
    throw new MoneyInputError();
  }
  if (verifiedCurrency.minorUnitExponent === 0) return minorUnits.toString();

  const scale = 10n ** BigInt(verifiedCurrency.minorUnitExponent);
  const integerPart = (minorUnits / scale).toString();
  const fractionPart = (minorUnits % scale)
    .toString()
    .padStart(verifiedCurrency.minorUnitExponent, "0");
  return integerPart + "." + fractionPart;
}
