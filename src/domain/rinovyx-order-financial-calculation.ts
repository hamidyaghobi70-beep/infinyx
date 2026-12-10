/**
 * RINOVYX OFG-02 deterministic calculation kernel.
 *
 * This module is intentionally pure: it performs no I/O, currency conversion,
 * tax-rate lookup, promotion discovery, or persistence. All policy-bearing
 * inputs must be supplied explicitly by a trusted server-side caller.
 */
export type FinancialComponentState =
  | "KNOWN_ZERO"
  | "KNOWN_NONZERO"
  | "NOT_APPLICABLE"
  | "UNKNOWN"
  | "CONFLICTED";

export interface OrderCalculationLineInput {
  readonly orderItemId: string;
  readonly unitPriceMinorUnits: string;
  readonly quantity: number;
}

export interface FixedOrderDiscountInput {
  readonly discountId: string;
  readonly amountMinorUnits: string;
  /** Stable, explicit order in which this discount is applied. */
  readonly stackingOrder: number;
  /** Omit only when every merchandise line is eligible. */
  readonly eligibleOrderItemIds?: readonly string[];
  readonly policyVersion: string;
}

export interface PayableComponentInput {
  readonly componentId: string;
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
  readonly kind: "tax" | "shipping" | "other";
  readonly state: FinancialComponentState;
  readonly amountMinorUnits?: string;
  readonly payable: boolean;
  /** Required for KNOWN_ZERO, KNOWN_NONZERO and NOT_APPLICABLE. */
  readonly evidenceRef?: string;
  readonly policyVersion?: string;
}

export interface DeterministicOrderCalculationInput {
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
  readonly calculationVersion: string;
  readonly discountStackingPolicyVersion: string;
  readonly discountAllocationAlgorithm: "largest-remainder-item-id-v1";
  readonly lines: readonly OrderCalculationLineInput[];
  readonly discounts: readonly FixedOrderDiscountInput[];
  readonly components: readonly PayableComponentInput[];
}

export interface OrderLineAllocation {
  readonly orderItemId: string;
  readonly grossMinorUnits: string;
  readonly discountMinorUnits: string;
  readonly netMerchandiseMinorUnits: string;
}

export interface OrderDiscountAllocation {
  readonly discountId: string;
  readonly amountMinorUnits: string;
  readonly allocations: readonly {
    readonly orderItemId: string;
    readonly amountMinorUnits: string;
    readonly remainderNumerator: string;
    readonly remainderRank: number;
  }[];
}

export interface DeterministicOrderCalculationResult {
  readonly completeness: "COMPLETE";
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
  readonly calculationVersion: string;
  readonly discountStackingPolicyVersion: string;
  readonly discountAllocationAlgorithm: "largest-remainder-item-id-v1";
  readonly merchandiseGrossMinorUnits: string;
  readonly merchandiseDiscountMinorUnits: string;
  readonly netMerchandiseMinorUnits: string;
  readonly payableTaxMinorUnits: string;
  readonly payableShippingMinorUnits: string;
  readonly payableOtherChargesMinorUnits: string;
  readonly customerPayableMinorUnits: string;
  readonly commissionEligibleMerchandiseMinorUnits: string;
  readonly lineAllocations: readonly OrderLineAllocation[];
  readonly discountAllocations: readonly OrderDiscountAllocation[];
}

export class OrderCalculationError extends Error {
  constructor(
    readonly code:
      | "invalid_input"
      | "unknown_component"
      | "conflicted_component"
      | "amount_overflow"
      | "discount_exceeds_eligible_merchandise"
      | "duplicate_identity"
      | "incomplete_evidence",
    message: string
  ) {
    super(message);
    this.name = "OrderCalculationError";
  }
}

const VERSION = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const INTEGER = /^(0|[1-9][0-9]*)$/u;

function requireVersion(value: string, field: string): void {
  if (!VERSION.test(value)) {
    throw new OrderCalculationError("invalid_input", `Invalid ${field}.`);
  }
}

function parseAmount(value: string, field: string, limit: bigint): bigint {
  if (!INTEGER.test(value)) {
    throw new OrderCalculationError("invalid_input", `Invalid ${field}.`);
  }
  const parsed = BigInt(value);
  if (parsed > limit) {
    throw new OrderCalculationError("amount_overflow", `${field} exceeds the supported amount limit.`);
  }
  return parsed;
}

function requireUnique(values: readonly string[], field: string): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (!IDENTIFIER.test(value) || seen.has(value)) {
      throw new OrderCalculationError("duplicate_identity", `Invalid or duplicate ${field}.`);
    }
    seen.add(value);
  }
}

function sum(values: Iterable<bigint>, limit: bigint): bigint {
  let total = 0n;
  for (const value of values) {
    total += value;
    if (total > limit) {
      throw new OrderCalculationError("amount_overflow", "Calculated total exceeds the supported amount limit.");
    }
  }
  return total;
}

/**
 * Allocate a fixed order-level discount proportionally using integer-only
 * largest remainder. Ties are resolved by ascending immutable order-item ID.
 */
function allocateDiscount(
  amount: bigint,
  eligible: readonly { orderItemId: string; net: bigint }[]
): Map<string, { amount: bigint; remainder: bigint; rank: number }> {
  // The caller has already bounded the order gross and every remaining line.
  const eligibleGross = eligible.reduce((total, line) => total + line.net, 0n);
  if (amount > eligibleGross || (eligibleGross === 0n && amount > 0n)) {
    throw new OrderCalculationError(
      "discount_exceeds_eligible_merchandise",
      "Discount exceeds eligible remaining merchandise."
    );
  }
  if (amount === 0n) {
    return new Map(eligible.map(line => [line.orderItemId, { amount: 0n, remainder: 0n, rank: 0 }]));
  }
  const ranked = eligible.map(line => {
    const numerator = amount * line.net;
    return {
      orderItemId: line.orderItemId,
      base: numerator / eligibleGross,
      remainder: numerator % eligibleGross,
      capacity: line.net
    };
  });
  const baseTotal = sum(ranked.map(line => line.base), amount);
  let residual = amount - baseTotal;
  const order = [...ranked].sort((a, b) =>
    a.remainder === b.remainder
      ? (a.orderItemId < b.orderItemId ? -1 : a.orderItemId > b.orderItemId ? 1 : 0)
      : a.remainder > b.remainder ? -1 : 1
  );
  const rankById = new Map(order.map((line, index) => [line.orderItemId, index + 1]));
  const extra = new Set<string>();
  for (const line of order) {
    if (residual === 0n) break;
    if (line.base < line.capacity) {
      extra.add(line.orderItemId);
      residual -= 1n;
    }
  }
  if (residual !== 0n) {
    throw new OrderCalculationError("invalid_input", "Discount allocation could not be reconciled.");
  }
  return new Map(ranked.map(line => [
    line.orderItemId,
    {
      amount: line.base + (extra.has(line.orderItemId) ? 1n : 0n),
      remainder: line.remainder,
      rank: rankById.get(line.orderItemId) ?? 0
    }
  ]));
}

export function calculateDeterministicOrderFinancials(
  input: DeterministicOrderCalculationInput
): DeterministicOrderCalculationResult {
  if (!CURRENCY.test(input.currencyCode) ||
      !Number.isInteger(input.currencyMinorUnitExponent) ||
      input.currencyMinorUnitExponent < 0 ||
      input.currencyMinorUnitExponent > 3 ||
      !Array.isArray(input.lines) || input.lines.length === 0 ||
      !Array.isArray(input.discounts) || !Array.isArray(input.components) ||
      input.discountAllocationAlgorithm !== "largest-remainder-item-id-v1") {
    throw new OrderCalculationError("invalid_input", "Invalid calculation context.");
  }
  requireVersion(input.calculationVersion, "calculation version");
  requireVersion(input.discountStackingPolicyVersion, "discount stacking policy version");

  // Match OFG-01's supported bound: 15 major-unit digits plus currency exponent.
  const limit = (10n ** 15n) * (10n ** BigInt(input.currencyMinorUnitExponent)) - 1n;
  requireUnique(input.lines.map(line => line.orderItemId), "order item ID");

  const lines = input.lines.map(line => {
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
        line.quantity > 2_147_483_647) {
      throw new OrderCalculationError("invalid_input", "Invalid order item quantity.");
    }
    const unit = parseAmount(line.unitPriceMinorUnits, "unit price", limit);
    const gross = unit * BigInt(line.quantity);
    if (gross > limit) {
      throw new OrderCalculationError("amount_overflow", "Order line exceeds the supported amount limit.");
    }
    return { orderItemId: line.orderItemId, gross, net: gross };
  }).sort((a, b) =>
    a.orderItemId < b.orderItemId ? -1 : a.orderItemId > b.orderItemId ? 1 : 0
  );

  const grossTotal = sum(lines.map(line => line.gross), limit);
  const orderedDiscounts = [...input.discounts].sort((a, b) => a.stackingOrder - b.stackingOrder);
  requireUnique(orderedDiscounts.map(discount => discount.discountId), "discount ID");
  const seenOrders = new Set<number>();
  const discountAllocations: OrderDiscountAllocation[] = [];
  let discountTotal = 0n;

  for (const discount of orderedDiscounts) {
    if (!Number.isSafeInteger(discount.stackingOrder) || discount.stackingOrder < 0 ||
        seenOrders.has(discount.stackingOrder)) {
      throw new OrderCalculationError("invalid_input", "Discount stacking order must be explicit and unique.");
    }
    seenOrders.add(discount.stackingOrder);
    requireVersion(discount.policyVersion, "discount policy version");
    const amount = parseAmount(discount.amountMinorUnits, "discount amount", limit);
    const eligibleIds = discount.eligibleOrderItemIds ?? lines.map(line => line.orderItemId);
    requireUnique(eligibleIds, "discount eligible item ID");
    const eligibleSet = new Set(eligibleIds);
    const eligibleLines = lines.filter(line => eligibleSet.has(line.orderItemId));
    if (eligibleLines.length !== eligibleSet.size) {
      throw new OrderCalculationError("invalid_input", "Discount references an unknown order item.");
    }
    const allocated = allocateDiscount(amount, eligibleLines.map(line => ({
      orderItemId: line.orderItemId, net: line.net
    })));
    for (const line of lines) {
      const allocation = allocated.get(line.orderItemId);
      if (allocation) line.net -= allocation.amount;
    }
    discountTotal += amount;
    if (discountTotal > grossTotal) {
      throw new OrderCalculationError("discount_exceeds_eligible_merchandise", "Total discounts exceed merchandise gross.");
    }
    discountAllocations.push({
      discountId: discount.discountId,
      amountMinorUnits: amount.toString(),
      allocations: [...allocated.entries()].map(([orderItemId, allocation]) => ({
        orderItemId,
        amountMinorUnits: allocation.amount.toString(),
        remainderNumerator: allocation.remainder.toString(),
        remainderRank: allocation.rank
      }))
    });
  }

  const componentIds = input.components.map(component => component.componentId);
  requireUnique(componentIds, "component ID");
  for (const requiredKind of ["tax", "shipping", "other"] as const) {
    if (!input.components.some(component => component.kind === requiredKind)) {
      throw new OrderCalculationError("incomplete_evidence", `Missing explicit ${requiredKind} component state.`);
    }
  }
  let tax = 0n;
  let shipping = 0n;
  let other = 0n;
  for (const component of input.components) {
    if (component.currencyCode !== input.currencyCode ||
        component.currencyMinorUnitExponent !== input.currencyMinorUnitExponent) {
      throw new OrderCalculationError("invalid_input", "Component currency and exponent must match the order.");
    }
    if (!["tax", "shipping", "other"].includes(component.kind) || typeof component.payable !== "boolean") {
      throw new OrderCalculationError("invalid_input", "Invalid financial component classification.");
    }
    if (!["KNOWN_ZERO", "KNOWN_NONZERO", "NOT_APPLICABLE", "UNKNOWN", "CONFLICTED"].includes(component.state)) {
      throw new OrderCalculationError("invalid_input", "Invalid financial component state.");
    }
    if (component.state === "UNKNOWN") {
      throw new OrderCalculationError("unknown_component", `Component ${component.componentId} is unknown.`);
    }
    if (component.state === "CONFLICTED") {
      throw new OrderCalculationError("conflicted_component", `Component ${component.componentId} is conflicted.`);
    }
    if (!component.evidenceRef || !IDENTIFIER.test(component.evidenceRef)) {
      throw new OrderCalculationError("incomplete_evidence", `Component ${component.componentId} requires evidence.`);
    }
    if (component.state === "NOT_APPLICABLE") {
      if (component.payable) {
        throw new OrderCalculationError("invalid_input", "NOT_APPLICABLE components cannot be payable.");
      }
      if (!component.policyVersion) {
        throw new OrderCalculationError("incomplete_evidence", "NOT_APPLICABLE components require a policy version.");
      }
      requireVersion(component.policyVersion, "component policy version");
      if (component.amountMinorUnits !== undefined) {
        throw new OrderCalculationError("invalid_input", "NOT_APPLICABLE components cannot carry an amount.");
      }
      continue;
    }
    if (component.amountMinorUnits === undefined) {
      throw new OrderCalculationError("incomplete_evidence", "Known components require an explicit amount.");
    }
    const amount = parseAmount(component.amountMinorUnits, "component amount", limit);
    if ((component.state === "KNOWN_ZERO" && amount !== 0n) ||
        (component.state === "KNOWN_NONZERO" && amount === 0n)) {
      throw new OrderCalculationError("invalid_input", "Component state does not match its amount.");
    }
    if (!component.policyVersion) {
      throw new OrderCalculationError("incomplete_evidence", "Known components require a policy/source version.");
    }
    requireVersion(component.policyVersion, "component policy version");
    if (!component.payable) continue;
    if (component.kind === "tax") tax += amount;
    else if (component.kind === "shipping") shipping += amount;
    else other += amount;
  }

  const netMerchandise = sum(lines.map(line => line.net), limit);
  const payableTotal = sum([netMerchandise, tax, shipping, other], limit);
  return {
    completeness: "COMPLETE",
    currencyCode: input.currencyCode,
    currencyMinorUnitExponent: input.currencyMinorUnitExponent,
    calculationVersion: input.calculationVersion,
    discountStackingPolicyVersion: input.discountStackingPolicyVersion,
    discountAllocationAlgorithm: input.discountAllocationAlgorithm,
    merchandiseGrossMinorUnits: grossTotal.toString(),
    merchandiseDiscountMinorUnits: discountTotal.toString(),
    netMerchandiseMinorUnits: netMerchandise.toString(),
    payableTaxMinorUnits: tax.toString(),
    payableShippingMinorUnits: shipping.toString(),
    payableOtherChargesMinorUnits: other.toString(),
    customerPayableMinorUnits: payableTotal.toString(),
    commissionEligibleMerchandiseMinorUnits: netMerchandise.toString(),
    lineAllocations: lines.map(line => ({
      orderItemId: line.orderItemId,
      grossMinorUnits: line.gross.toString(),
      discountMinorUnits: (line.gross - line.net).toString(),
      netMerchandiseMinorUnits: line.net.toString()
    })),
    discountAllocations
  };
}
