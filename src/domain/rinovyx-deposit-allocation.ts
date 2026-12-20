export interface DepositAllocationInput {
  readonly orderTotalMinorUnits: string;
  readonly commissionBasisMinorUnits: string;
  readonly commissionRateBps: number;
  readonly categoryId: string;
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
  readonly sellerAuthorizationId: string;
  readonly sellerAuthorizationVersion: string;
  readonly commissionPolicyVersion: string;
  readonly depositTermsVersion: string;
}

export interface DepositAllocation {
  readonly orderTotalMinorUnits: string;
  readonly depositMinorUnits: string;
  readonly sellerDirectBalanceMinorUnits: string;
  readonly commissionBasisMinorUnits: string;
  readonly commissionRateBps: number;
  readonly categoryId: string;
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
  readonly sellerAuthorizationId: string;
  readonly sellerAuthorizationVersion: string;
  readonly commissionPolicyVersion: string;
  readonly depositTermsVersion: string;
}

export interface BuyerCheckoutView {
  readonly orderTotalMinorUnits: string;
  readonly depositMinorUnits: string;
  readonly sellerDirectBalanceMinorUnits: string;
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
  readonly depositLabel: "بیعانه";
}

const POSITIVE_INTEGER = /^(0|[1-9][0-9]*)$/u;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
const MAX_MINOR_UNITS = 9223372036854775807n;

/** Calculate a deposit equal to the seller's approved category commission.
 * Uses integer minor units and round-half-up; never uses floating point.
 * This pure function does not authorize collection or enable payment execution.
 */
export function calculateDepositAllocation(input: DepositAllocationInput): DepositAllocation {
  if (!POSITIVE_INTEGER.test(input.orderTotalMinorUnits) ||
      !POSITIVE_INTEGER.test(input.commissionBasisMinorUnits)) {
    throw new TypeError("invalid_financial_amount");
  }
  if (!Number.isInteger(input.commissionRateBps) ||
      input.commissionRateBps < 1 || input.commissionRateBps > 10000) {
    throw new RangeError("invalid_commission_rate");
  }
  if (!CURRENCY.test(input.currencyCode) ||
      !Number.isInteger(input.currencyMinorUnitExponent) ||
      input.currencyMinorUnitExponent < 0 || input.currencyMinorUnitExponent > 3) {
    throw new TypeError("invalid_currency");
  }
  for (const [value, code] of [
    [input.categoryId, "missing_category_id"],
    [input.sellerAuthorizationId, "missing_seller_authorization"],
    [input.sellerAuthorizationVersion, "missing_seller_authorization_version"],
    [input.commissionPolicyVersion, "missing_commission_policy_version"],
    [input.depositTermsVersion, "missing_deposit_terms_version"]
  ] as const) {
    if (!VERSION.test(value)) throw new TypeError(code);
  }

  const total = BigInt(input.orderTotalMinorUnits);
  const basis = BigInt(input.commissionBasisMinorUnits);
  if (total <= 0n || total > MAX_MINOR_UNITS || basis <= 0n || basis > total) {
    throw new RangeError("invalid_commission_basis");
  }
  const numerator = basis * BigInt(input.commissionRateBps);
  const commission = (numerator + 5000n) / 10000n;
  if (commission <= 0n || commission >= total || commission > MAX_MINOR_UNITS) {
    throw new RangeError("invalid_deposit_amount");
  }
  const remainder = total - commission;
  return Object.freeze({
    orderTotalMinorUnits: total.toString(),
    depositMinorUnits: commission.toString(),
    sellerDirectBalanceMinorUnits: remainder.toString(),
    commissionBasisMinorUnits: basis.toString(),
    commissionRateBps: input.commissionRateBps,
    categoryId: input.categoryId,
    currencyCode: input.currencyCode,
    currencyMinorUnitExponent: input.currencyMinorUnitExponent,
    sellerAuthorizationId: input.sellerAuthorizationId,
    sellerAuthorizationVersion: input.sellerAuthorizationVersion,
    commissionPolicyVersion: input.commissionPolicyVersion,
    depositTermsVersion: input.depositTermsVersion
  });
}

/** Explicit allow-list: private commission terms and agreement references never reach buyer DTOs. */
export function toBuyerCheckoutView(allocation: DepositAllocation): BuyerCheckoutView {
  return Object.freeze({
    orderTotalMinorUnits: allocation.orderTotalMinorUnits,
    depositMinorUnits: allocation.depositMinorUnits,
    sellerDirectBalanceMinorUnits: allocation.sellerDirectBalanceMinorUnits,
    currencyCode: allocation.currencyCode,
    currencyMinorUnitExponent: allocation.currencyMinorUnitExponent,
    depositLabel: "بیعانه"
  });
}
