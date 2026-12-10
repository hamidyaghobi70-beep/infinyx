import type {
  PersistedDraftOrderIdentity,
  PersistedOrderItemEvidence,
  TrustedOrderDiscountEvidence,
  TrustedPayableComponentEvidence
} from "./rinovyx-order-financial-input-adapter.js";

/**
 * Transaction-scoped read contract for OFG-02 trusted evidence.
 * Ports only: no database adapter, SQL, transaction manager or policy decisions.
 */
export interface OrderFinancialEvidenceScope {
  readonly tenantId: string;
  readonly orderId: string;
}

/** Runtime implementation must represent a live, tenant-authorized DB transaction. */
export interface OrderFinancialEvidenceTransaction {
  readonly scope: OrderFinancialEvidenceScope;
  readonly transactionId: string;
}

export type DiscountPolicyEvaluation =
  | { readonly status: "evaluated_none"; readonly policyVersion: string; readonly evidenceRef: string }
  | { readonly status: "evaluated_with_discounts"; readonly policyVersion: string; readonly evidenceRef: string; readonly discounts: readonly TrustedOrderDiscountEvidence[] }
  | { readonly status: "unavailable"; readonly reasonCode: string }
  | { readonly status: "conflicted"; readonly reasonCode: string };

export type ComponentEvidenceEvaluation =
  | { readonly status: "complete"; readonly components: readonly TrustedPayableComponentEvidence[]; readonly sourceVersion: string }
  | { readonly status: "incomplete"; readonly reasonCode: string }
  | { readonly status: "conflicted"; readonly reasonCode: string };

export interface OrderFinancialEvidenceRepository {
  /** Lock and return only a draft order belonging to this transaction tenant. */
  lockDraftOrder(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<PersistedDraftOrderIdentity | null>;

  /** Load frozen item IDs, quantities, unit prices and currency from persisted rows. */
  loadPersistedItems(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<readonly PersistedOrderItemEvidence[]>;

  /**
   * Return a discriminated policy evaluation. evaluated_none is valid only
   * after successful evaluation; unavailable/conflicted must fail closed.
   */
  loadApprovedDiscountEvidence(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<DiscountPolicyEvaluation>;

  /**
   * Return explicit tax/shipping/other component classifications. Incomplete
   * or conflicted evidence must never be translated to zero.
   */
  loadPayableComponentEvidence(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<ComponentEvidenceEvaluation>;
}

export interface OrderFinancialPolicyVersionProvider {
  getCalculationVersion(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<string>;

  getDiscountStackingPolicyVersion(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<string>;
}

/**
 * The caller must establish one transaction and pass the same handle to every
 * method. Orchestration is intentionally deferred until persistence, access
 * control and transaction contracts are approved.
 */
