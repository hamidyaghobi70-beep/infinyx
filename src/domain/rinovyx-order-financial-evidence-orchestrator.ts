import {
  calculateTrustedDraftOrder
} from "./rinovyx-order-financial-input-adapter.js";
import {
  mapOrderFinancialEvidenceToCalculationContext,
  type MappedOrderFinancialEvidence
} from "./rinovyx-order-financial-evidence-mapper.js";
import type {
  OrderFinancialEvidenceRepository,
  OrderFinancialEvidenceTransaction,
  OrderFinancialPolicyVersionProvider
} from "./rinovyx-order-financial-evidence-ports.js";
import type {
  DeterministicOrderCalculationResult
} from "./rinovyx-order-financial-calculation.js";

export interface OrderFinancialEvidenceOrchestrationResult {
  readonly calculation: DeterministicOrderCalculationResult;
  readonly provenance: MappedOrderFinancialEvidence["provenance"];
}

export class OrderFinancialEvidenceOrchestrationError extends Error {
  constructor(
    readonly code:
      | "invalid_transaction_scope"
      | "order_not_found"
      | "order_scope_mismatch",
    message: string
  ) {
    super(message);
    this.name = "OrderFinancialEvidenceOrchestrationError";
  }
}

/**
 * Reads and calculates a draft order through injected transaction-scoped ports.
 *
 * The caller owns and authorizes the live tenant transaction. The same
 * transaction object is passed to every port. Calls are intentionally
 * sequential for compatibility with single-connection transaction clients.
 *
 * This function calculates only: it does not persist a snapshot, confirm an
 * order, mutate status, create a ledger entry, or authorize a payment.
 */
export async function calculateDraftOrderFromEvidence(
  transaction: OrderFinancialEvidenceTransaction,
  repository: OrderFinancialEvidenceRepository,
  versions: OrderFinancialPolicyVersionProvider
): Promise<OrderFinancialEvidenceOrchestrationResult> {
  if (!transaction || !transaction.transactionId?.trim() ||
      !transaction.scope?.tenantId?.trim() || !transaction.scope?.orderId?.trim()) {
    throw new OrderFinancialEvidenceOrchestrationError(
      "invalid_transaction_scope",
      "A live tenant-scoped order transaction is required."
    );
  }

  const order = await repository.lockDraftOrder(transaction);
  if (!order) {
    throw new OrderFinancialEvidenceOrchestrationError(
      "order_not_found",
      "The draft order was not found in the transaction tenant."
    );
  }
  if (order.tenantId !== transaction.scope.tenantId ||
      order.orderId !== transaction.scope.orderId ||
      order.status !== "draft") {
    throw new OrderFinancialEvidenceOrchestrationError(
      "order_scope_mismatch",
      "The locked order does not match the tenant/order transaction scope."
    );
  }

  // Keep all evidence reads and version selection on the exact same transaction.
  const items = await repository.loadPersistedItems(transaction);
  const discountEvaluation = await repository.loadApprovedDiscountEvidence(transaction);
  const componentEvaluation = await repository.loadPayableComponentEvidence(transaction);
  const calculationVersion = await versions.getCalculationVersion(transaction);
  const discountStackingPolicyVersion =
    await versions.getDiscountStackingPolicyVersion(transaction);

  const mapped = mapOrderFinancialEvidenceToCalculationContext({
    order,
    items,
    discountEvaluation,
    componentEvaluation,
    calculationVersion,
    discountStackingPolicyVersion
  });

  return {
    calculation: calculateTrustedDraftOrder(mapped.calculationContext),
    provenance: mapped.provenance
  };
}
