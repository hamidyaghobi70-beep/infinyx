import type {
  PersistedDraftOrderIdentity,
  PersistedOrderItemEvidence,
  TrustedOrderDiscountEvidence,
  TrustedPayableComponentEvidence
} from "./rinovyx-order-financial-input-adapter.js";

/**
 * Transaction-scoped read contract for OFG-02 trusted evidence.
 *
 * Implementations must bind every query to the same tenant transaction and
 * order lock. This file defines ports only; it contains no database adapter,
 * SQL, transaction manager, policy decisions or persistence behavior.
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

export interface OrderFinancialEvidenceRepository {
  /**
   * Must acquire/confirm a row lock and return only a tenant-scoped draft order.
   * Return null for missing, non-draft, or out-of-scope orders.
   */
  lockDraftOrder(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<PersistedDraftOrderIdentity | null>;

  /** Must return frozen item identities/prices from the same transaction. */
  loadPersistedItems(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<readonly PersistedOrderItemEvidence[]>;

  /**
   * Must return only effective, approved, versioned fixed discounts for this
   * order. No client-provided discount amount or eligibility may be trusted.
   * An empty array means no discount only when the repository can attest that
   * the applicable policy evaluation completed successfully.
   */
  loadApprovedDiscountEvidence(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<readonly TrustedOrderDiscountEvidence[]>;

  /**
   * Must return explicit tax, shipping and other component classifications.
   * Missing, unknown or conflicting evidence must not be translated to zero.
   * Each returned component must carry evidence/policy provenance as required
   * by the calculation kernel.
   */
  loadPayableComponentEvidence(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<readonly TrustedPayableComponentEvidence[]>;
}

export interface OrderFinancialPolicyVersionProvider {
  /** Resolve an immutable, effective calculation algorithm version. */
  getCalculationVersion(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<string>;

  /** Resolve an immutable discount stacking policy version. */
  getDiscountStackingPolicyVersion(
    transaction: OrderFinancialEvidenceTransaction
  ): Promise<string>;
}

/**
 * The caller must create one transaction, establish its tenant/order scope,
 * and pass that same transaction to every repository method. This helper is
 * intentionally absent: orchestration belongs in a later application-service
 * layer after persistence, access-control and transaction contracts are approved.
 */
