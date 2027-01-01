/**
 * RM10 seller commission outstanding-balance cap.
 *
 * This is a pure decision function only. It does not calculate commission,
 * read/write a wallet, accept an order, create a suspension, or verify payment.
 * The authoritative integration must call it inside the same transaction that
 * locks the seller account and order, posts commission, and changes order state.
 */
export const RINOVYX_SELLER_COMMISSION_CAP_TOMAN = 2_000_000n;
export const RINOVYX_SELLER_COMMISSION_CAP_IRR = 20_000_000n;

export interface RinovyxSellerCommissionCapInput {
  readonly outstandingMinorUnits: bigint;
  readonly proposedCommissionMinorUnits: bigint;
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
}

export type RinovyxSellerCommissionCapDecision =
  | {
      readonly allowed: true;
      readonly projectedOutstandingMinorUnits: bigint;
      /** True only when this accepted order reaches the exact cap. */
      readonly suspendAfterAcceptance: boolean;
      readonly remainingCapacityMinorUnits: bigint;
    }
  | {
      readonly allowed: false;
      readonly reason: "commission_cap_reached" | "commission_would_exceed_cap" | "unsupported_cap_currency";
      /** Existing balance at/above the cap requires seller-level new-order suspension. */
      readonly suspendSeller: boolean;
      readonly projectedOutstandingMinorUnits: bigint | null;
      readonly remainingCapacityMinorUnits: bigint | null;
    };

/**
 * Enforces the RM10 cap of 2,000,000 toman (20,000,000 IRR).
 *
 * - IRR with exponent 0 is the only supported cap currency in this policy.
 * - An order that lands exactly on the cap may be accepted and posted; after
 *   that atomic acceptance, new-order acceptance must be suspended.
 * - An order that would exceed the cap is rejected individually. The seller
 *   is not suspended until the outstanding balance actually reaches the cap.
 * - Once the current outstanding balance is at/above the cap, new acceptance
 *   is blocked until verified payment lowers the balance.
 */
export function evaluateRinovyxSellerCommissionCap(
  input: RinovyxSellerCommissionCapInput
): RinovyxSellerCommissionCapDecision {
  if (input.outstandingMinorUnits < 0n || input.proposedCommissionMinorUnits < 0n) {
    throw new RangeError("Seller commission amounts cannot be negative.");
  }
  if (input.currencyCode !== "IRR" || input.currencyMinorUnitExponent !== 0) {
    return {
      allowed: false,
      reason: "unsupported_cap_currency",
      suspendSeller: false,
      projectedOutstandingMinorUnits: null,
      remainingCapacityMinorUnits: null
    };
  }

  const cap = RINOVYX_SELLER_COMMISSION_CAP_IRR;
  if (input.outstandingMinorUnits >= cap) {
    return {
      allowed: false,
      reason: "commission_cap_reached",
      suspendSeller: true,
      projectedOutstandingMinorUnits: input.outstandingMinorUnits + input.proposedCommissionMinorUnits,
      remainingCapacityMinorUnits: 0n
    };
  }

  const projected = input.outstandingMinorUnits + input.proposedCommissionMinorUnits;
  const remaining = cap - input.outstandingMinorUnits;
  if (projected > cap) {
    return {
      allowed: false,
      reason: "commission_would_exceed_cap",
      suspendSeller: false,
      projectedOutstandingMinorUnits: projected,
      remainingCapacityMinorUnits: remaining
    };
  }

  return {
    allowed: true,
    projectedOutstandingMinorUnits: projected,
    suspendAfterAcceptance: projected === cap,
    remainingCapacityMinorUnits: cap - projected
  };
}
