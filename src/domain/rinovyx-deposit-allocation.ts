export interface CategoryCommissionInput {
  readonly categoryId: string;
  readonly commissionBasisMinorUnits: string;
  readonly commissionRateBps: number;
}

export interface DepositAllocationInput {
  readonly orderTotalMinorUnits: string;
  readonly categoryAllocations: readonly CategoryCommissionInput[];
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
  readonly sellerAuthorizationId: string;
  readonly sellerAuthorizationVersion: string;
  readonly commissionPolicyVersion: string;
  readonly depositTermsVersion: string;
}

export interface CategoryCommissionAllocation {
  readonly categoryId: string;
  readonly commissionBasisMinorUnits: string;
  readonly commissionRateBps: number;
  readonly commissionMinorUnits: string;
}

export interface DepositAllocation {
  readonly orderTotalMinorUnits: string;
  readonly depositMinorUnits: string;
  readonly sellerDirectBalanceMinorUnits: string;
  readonly categoryAllocations: readonly CategoryCommissionAllocation[];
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

/** Calculate one deposit from all category commission components.
 * Each category is rounded independently using integer minor units and round-half-up.
 * This pure function does not authorize collection or enable payment execution.
 */
export function calculateDepositAllocation(input: DepositAllocationInput): DepositAllocation {
  if (!POSITIVE_INTEGER.test(input.orderTotalMinorUnits)) {
    throw new TypeError("invalid_financial_amount");
  }
  if (!Array.isArray(input.categoryAllocations) ||
      input.categoryAllocations.length < 1 || input.categoryAllocations.length > 50) {
    throw new TypeError("invalid_category_allocations");
  }
  if (!CURRENCY.test(input.currencyCode) ||
      !Number.isInteger(input.currencyMinorUnitExponent) ||
      input.currencyMinorUnitExponent < 0 || input.currencyMinorUnitExponent > 3) {
    throw new TypeError("invalid_currency");
  }
  for (const [value, code] of [
    [input.sellerAuthorizationId, "missing_seller_authorization"],
    [input.sellerAuthorizationVersion, "missing_seller_authorization_version"],
    [input.commissionPolicyVersion, "missing_commission_policy_version"],
    [input.depositTermsVersion, "missing_deposit_terms_version"]
  ] as const) {
    if (!VERSION.test(value)) throw new TypeError(code);
  }

  const total = BigInt(input.orderTotalMinorUnits);
  if (total <= 0n || total > MAX_MINOR_UNITS) {
    throw new RangeError("invalid_order_total");
  }

  const seenCategories = new Set<string>();
  let totalDeposit = 0n;
  let totalCommissionBasis = 0n;
  const allocations = input.categoryAllocations.map(component => {
    if (!VERSION.test(component.categoryId) || seenCategories.has(component.categoryId)) {
      throw new TypeError("invalid_or_duplicate_category_id");
    }
    seenCategories.add(component.categoryId);
    if (!POSITIVE_INTEGER.test(component.commissionBasisMinorUnits)) {
      throw new TypeError("invalid_financial_amount");
    }
    if (!Number.isInteger(component.commissionRateBps) ||
        component.commissionRateBps < 1 || component.commissionRateBps > 10000) {
      throw new RangeError("invalid_commission_rate");
    }
    const basis = BigInt(component.commissionBasisMinorUnits);
    if (basis <= 0n || basis > total || basis > MAX_MINOR_UNITS) {
      throw new RangeError("invalid_commission_basis");
    }
    const commission = (basis * BigInt(component.commissionRateBps) + 5000n) / 10000n;
    if (commission <= 0n || commission > MAX_MINOR_UNITS) {
      throw new RangeError("invalid_category_commission_amount");
    }
    totalDeposit += commission;
    totalCommissionBasis += basis;
    return Object.freeze({
      categoryId: component.categoryId,
      commissionBasisMinorUnits: basis.toString(),
      commissionRateBps: component.commissionRateBps,
      commissionMinorUnits: commission.toString()
    });
  });

  if (totalCommissionBasis > total || totalDeposit <= 0n ||
      totalDeposit >= total || totalDeposit > MAX_MINOR_UNITS) {
    throw new RangeError("invalid_deposit_amount");
  }

  return Object.freeze({
    orderTotalMinorUnits: total.toString(),
    depositMinorUnits: totalDeposit.toString(),
    sellerDirectBalanceMinorUnits: (total - totalDeposit).toString(),
    categoryAllocations: Object.freeze(allocations),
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
