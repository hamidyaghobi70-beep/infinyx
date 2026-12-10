export interface RinovyxCommissionFinancialSnapshot {
  readonly currencyCode: string;
  readonly merchandiseSubtotalMinorUnits: string;
  readonly discountMinorUnits: string;
  readonly taxMinorUnits: string;
  readonly shippingMinorUnits: string;
  readonly otherChargeMinorUnits: string;
}

export type RinovyxCommissionBasisResult =
  | { readonly kind: "ready"; readonly commissionableNetMinorUnits: bigint }
  | { readonly kind: "discount_allocation_required" }
  | { readonly kind: "snapshot_mismatch" }
  | { readonly kind: "invalid_snapshot" };

function parseNonNegativeMinorUnits(value: string): bigint | null {
  if (!/^(0|[1-9][0-9]*)$/u.test(value)) return null;
  try {
    const parsed = BigInt(value);
    return parsed <= 9_223_372_036_854_775_807n ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Commission is based on net merchandise actually collected.
 * Tax, shipping and other charges are never included. Until discounts have a
 * verified item/category allocation, a non-zero order discount fails closed.
 */
export function resolveRinovyxCommissionBasis(
  snapshot: RinovyxCommissionFinancialSnapshot,
  itemMerchandiseGrossMinorUnits: bigint,
  orderCurrencyCode: string
): RinovyxCommissionBasisResult {
  const subtotal = parseNonNegativeMinorUnits(snapshot.merchandiseSubtotalMinorUnits);
  const discount = parseNonNegativeMinorUnits(snapshot.discountMinorUnits);
  const tax = parseNonNegativeMinorUnits(snapshot.taxMinorUnits);
  const shipping = parseNonNegativeMinorUnits(snapshot.shippingMinorUnits);
  const other = parseNonNegativeMinorUnits(snapshot.otherChargeMinorUnits);

  if (
    !snapshot.currencyCode ||
    snapshot.currencyCode !== orderCurrencyCode ||
    subtotal === null ||
    discount === null ||
    tax === null ||
    shipping === null ||
    other === null ||
    discount > subtotal ||
    itemMerchandiseGrossMinorUnits < 0n
  ) {
    return { kind: "invalid_snapshot" };
  }

  if (discount > 0n) return { kind: "discount_allocation_required" };
  if (itemMerchandiseGrossMinorUnits !== subtotal) return { kind: "snapshot_mismatch" };

  return { kind: "ready", commissionableNetMinorUnits: subtotal - discount };
}
