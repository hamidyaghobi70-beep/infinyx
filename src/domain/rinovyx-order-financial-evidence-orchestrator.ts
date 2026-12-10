import { isAuthenticatedPrincipal, type AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import {
  calculateTrustedDraftOrder
} from "./rinovyx-order-financial-input-adapter.js";
import {
  mapOrderFinancialEvidenceToCalculationContext,
  type MappedOrderFinancialEvidence
} from "./rinovyx-order-financial-evidence-mapper.js";
import type {
  OrderFinancialEvidenceRepository,
  OrderFinancialPolicyVersionProvider
} from "./rinovyx-order-financial-evidence-ports.js";
import type {
  DeterministicOrderCalculationResult
} from "./rinovyx-order-financial-calculation.js";

const ORDER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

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
 * The transaction must be the genuine TenantTransaction created by
 * withTenantTransaction, and the principal must match its registered context.
 * The order ID is an explicit resource selector; tenant identity is derived
 * only from the trusted transaction context, never from the request.
 *
 * The exact same live transaction object is passed sequentially to every
 * evidence and version port. This function calculates only: it does not
 * persist a snapshot, confirm an order, mutate status, create a ledger entry,
 * or authorize a payment.
 */
export async function calculateDraftOrderFromEvidence(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  orderId: string,
  repository: OrderFinancialEvidenceRepository,
  versions: OrderFinancialPolicyVersionProvider
): Promise<OrderFinancialEvidenceOrchestrationResult> {
  let tenantId: string;
  try {
    if (!isAuthenticatedPrincipal(principal) || typeof orderId !== "string" || !ORDER_UUID.test(orderId)) {
      throw new Error("invalid order selector");
    }
    tenantId = getTenantTransactionContext(transaction, principal).tenantId;
  } catch {
    throw new OrderFinancialEvidenceOrchestrationError(
      "invalid_transaction_scope",
      "A genuine authenticated tenant transaction and valid order ID are required."
    );
  }

  const order = await repository.lockDraftOrder(transaction, orderId);
  if (!order) {
    throw new OrderFinancialEvidenceOrchestrationError(
      "order_not_found",
      "The draft order was not found in the transaction tenant."
    );
  }
  if (order.tenantId !== tenantId ||
      order.orderId !== orderId ||
      order.status !== "draft") {
    throw new OrderFinancialEvidenceOrchestrationError(
      "order_scope_mismatch",
      "The locked order does not match the authenticated tenant/order scope."
    );
  }

  // Keep all evidence reads and version selection on the exact same transaction.
  const items = await repository.loadPersistedItems(transaction, orderId);
  const discountEvaluation = await repository.loadApprovedDiscountEvidence(transaction, orderId);
  const componentEvaluation = await repository.loadPayableComponentEvidence(transaction, orderId);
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
