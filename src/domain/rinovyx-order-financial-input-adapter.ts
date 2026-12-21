import {
  type DeterministicOrderCalculationInput,
  type FixedOrderDiscountInput,
  type PayableComponentInput,
  calculateDeterministicOrderFinancials
} from "./rinovyx-order-financial-calculation.js";

export interface PersistedDraftOrderIdentity {
  readonly tenantId: string;
  readonly orderId: string;
  readonly status: "draft";
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
}

export interface PersistedOrderItemEvidence {
  readonly tenantId: string;
  readonly orderId: string;
  readonly orderItemId: string;
  readonly quantity: number;
  readonly unitPriceMinorUnits: string;
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
}

/** Must be loaded by a trusted server-side policy/evidence repository, never copied from HTTP input. */
export interface TrustedOrderDiscountEvidence extends FixedOrderDiscountInput {
  readonly tenantId: string;
  readonly orderId: string;
}

/** Must be loaded by a trusted server-side evidence repository, never copied from HTTP input. */
export interface TrustedPayableComponentEvidence extends PayableComponentInput {
  readonly tenantId: string;
  readonly orderId: string;
}

export interface TrustedOrderCalculationContext {
  readonly order: PersistedDraftOrderIdentity;
  readonly items: readonly PersistedOrderItemEvidence[];
  readonly discounts: readonly TrustedOrderDiscountEvidence[];
  readonly components: readonly TrustedPayableComponentEvidence[];
  readonly calculationVersion: string;
  readonly discountStackingPolicyVersion: string;
}

/**
 * Converts tenant-scoped, persisted order evidence and separately loaded trusted
 * policy evidence into the pure OFG-02 kernel input. This adapter performs no
 * database access and deliberately accepts no request/client payload.
 */
export function buildTrustedOrderCalculationInput(
  context: TrustedOrderCalculationContext
): DeterministicOrderCalculationInput {
  const { order } = context;
  if (!order.tenantId || !order.orderId || order.status !== "draft") {
    throw new TypeError("A tenant-scoped draft order is required.");
  }
  if (!Array.isArray(context.items) || context.items.length === 0) {
    throw new TypeError("Persisted order item evidence is required.");
  }
  if (!Array.isArray(context.discounts) || !Array.isArray(context.components)) {
    throw new TypeError("Trusted discount and component evidence collections are required.");
  }

  const itemIds = new Set<string>();
  for (const item of context.items) {
    if (item.tenantId !== order.tenantId || item.orderId !== order.orderId ||
        item.currencyCode !== order.currencyCode ||
        item.currencyMinorUnitExponent !== order.currencyMinorUnitExponent ||
        !item.orderItemId || itemIds.has(item.orderItemId)) {
      throw new TypeError("Order item evidence identity or currency mismatch.");
    }
    itemIds.add(item.orderItemId);
  }

  for (const discount of context.discounts) {
    if (discount.tenantId !== order.tenantId || discount.orderId !== order.orderId) {
      throw new TypeError("Discount evidence belongs to a different tenant or order.");
    }
    if (discount.eligibleOrderItemIds?.some((id: string) => !itemIds.has(id))) {
      throw new TypeError("Discount evidence references an item outside this order.");
    }
  }

  for (const component of context.components) {
    if (component.tenantId !== order.tenantId || component.orderId !== order.orderId ||
        component.currencyCode !== order.currencyCode ||
        component.currencyMinorUnitExponent !== order.currencyMinorUnitExponent) {
      throw new TypeError("Charge component evidence identity or currency mismatch.");
    }
  }

  const input: DeterministicOrderCalculationInput = {
    currencyCode: order.currencyCode,
    currencyMinorUnitExponent: order.currencyMinorUnitExponent,
    calculationVersion: context.calculationVersion,
    discountStackingPolicyVersion: context.discountStackingPolicyVersion,
    discountAllocationAlgorithm: "largest-remainder-item-id-v1",
    lines: context.items.map(item => ({
      orderItemId: item.orderItemId,
      unitPriceMinorUnits: item.unitPriceMinorUnits,
      quantity: item.quantity
    })),
    discounts: context.discounts.map(discount => ({
      discountId: discount.discountId,
      amountMinorUnits: discount.amountMinorUnits,
      stackingOrder: discount.stackingOrder,
      eligibleOrderItemIds: discount.eligibleOrderItemIds,
      policyVersion: discount.policyVersion
    })),
    components: context.components.map(component => ({
      componentId: component.componentId,
      currencyCode: component.currencyCode,
      currencyMinorUnitExponent: component.currencyMinorUnitExponent,
      kind: component.kind,
      state: component.state,
      amountMinorUnits: component.amountMinorUnits,
      payable: component.payable,
      evidenceRef: component.evidenceRef,
      policyVersion: component.policyVersion
    }))
  };

  return input;
}

/** Convenience boundary: build trusted input and immediately invoke the pure kernel. */
export function calculateTrustedDraftOrder(
  context: TrustedOrderCalculationContext
) {
  return calculateDeterministicOrderFinancials(buildTrustedOrderCalculationInput(context));
}
