import type {
  PersistedDraftOrderIdentity,
  PersistedOrderItemEvidence,
  TrustedOrderDiscountEvidence,
  TrustedPayableComponentEvidence
} from "./rinovyx-order-financial-input-adapter.js";
import type { TenantTransaction } from "../persistence/tenant-transaction.js";

/**
 * Transaction-scoped read contract for OFG-02 trusted evidence.
 * Every method receives the real transaction object created by withTenantTransaction.
 * No method may open an independent connection or infer tenant identity from request data.
 */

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
  /** Lock and return only the requested draft order in the authorized tenant transaction. */
  lockDraftOrder(
    transaction: TenantTransaction,
    orderId: string
  ): Promise<PersistedDraftOrderIdentity | null>;

  /** Load frozen item IDs, quantities, unit prices and currency from persisted rows. */
  loadPersistedItems(
    transaction: TenantTransaction,
    orderId: string
  ): Promise<readonly PersistedOrderItemEvidence[]>;

  /** evaluated_none is valid only after successful policy evaluation; unavailable/conflicted fail closed. */
  loadApprovedDiscountEvidence(
    transaction: TenantTransaction,
    orderId: string
  ): Promise<DiscountPolicyEvaluation>;

  /** Explicit tax/shipping/other classifications; incomplete/conflicted must never be translated to zero. */
  loadPayableComponentEvidence(
    transaction: TenantTransaction,
    orderId: string
  ): Promise<ComponentEvidenceEvaluation>;
}

export interface OrderFinancialPolicyVersionProvider {
  getCalculationVersion(transaction: TenantTransaction): Promise<string>;
  getDiscountStackingPolicyVersion(transaction: TenantTransaction): Promise<string>;
}

/**
 * The caller must establish one authenticated, tenant-authorized transaction
 * and pass the exact same TenantTransaction instance to every repository port.
 * The orchestration layer verifies its authenticity through the tenant
 * transaction context registry; structural lookalikes are rejected.
 */
