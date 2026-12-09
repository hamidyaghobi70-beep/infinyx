/**
 * Tenant-scoped refund-request persistence contract.
 *
 * Implementations must use one transaction and serialize all reservations
 * against the original payment (for example, by locking its payment row).
 * This port deliberately contains no SQL, provider handoff, or financial IO.
 */
import type { SubscriptionRefundRequest } from "./subscription-refund-workflow.js";
import type { SubscriptionActor } from "./subscription-repository.js";

export interface OriginalSubscriptionPaymentSnapshot {
  readonly tenantId: string;
  readonly invoiceId: string;
  readonly paymentEventId: string;
  readonly providerNamespace: string;
  readonly providerAccountRef: string;
  readonly amountMinorUnits: string;
  readonly currencyCode: string;
  readonly verificationState: "verified" | "unverified" | "review_required";
}

export interface SubscriptionRefundAuditEvent {
  readonly eventId: string;
  readonly tenantId: string;
  readonly refundRequestId: string;
  readonly actor: SubscriptionActor;
  readonly action: "request" | "approve" | "reject" | "cancel" |
    "begin_handoff" | "mark_unknown_outcome" | "record_provider_result";
  readonly previousVersion: number;
  readonly resultingVersion: number;
  readonly occurredAt: string;
  readonly correlationId: string;
}

export interface CreateSubscriptionRefundInput {
  readonly request: SubscriptionRefundRequest;
  readonly idempotencyKey: string;
  readonly actor: SubscriptionActor;
  readonly correlationId: string;
  readonly auditEvent: SubscriptionRefundAuditEvent;
}

export type RefundCreateResult =
  | { readonly status: "created"; readonly request: SubscriptionRefundRequest }
  | { readonly status: "idempotent_replay"; readonly request: SubscriptionRefundRequest }
  | { readonly status: "idempotency_conflict" };

export interface SubscriptionRefundTransaction {
  /**
   * Must lock/serialize the original payment row until transaction end.
   * This lock is the concurrency boundary for cumulative partial refunds.
   */
  lockOriginalPayment(input: {
    readonly tenantId: string;
    readonly invoiceId: string;
    readonly paymentEventId: string;
  }): Promise<OriginalSubscriptionPaymentSnapshot | null>;

  /** Sum reservations for this payment in minor units, under the same lock.
   * Include requested, approved, handoff_started, unknown_outcome and succeeded.
   * Exclude rejected, failed and cancelled.
   */
  getReservedRefundTotal(input: {
    readonly tenantId: string;
    readonly invoiceId: string;
    readonly paymentEventId: string;
  }): Promise<string>;

  /** Read one refund request by its tenant-scoped aggregate identity. */
  getById(input: {
    readonly tenantId: string;
    readonly refundRequestId: string;
  }): Promise<SubscriptionRefundRequest | null>;

  /** Tenant-scoped idempotency lookup; payload comparison is mandatory. */
  findByIdempotencyKey(input: {
    readonly tenantId: string;
    readonly idempotencyKey: string;
  }): Promise<{ readonly request: SubscriptionRefundRequest; readonly payloadFingerprint: string } | null>;

  /** Must atomically insert request, idempotency identity, and initial audit. */
  createWithAudit(input: CreateSubscriptionRefundInput & {
    readonly payloadFingerprint: string;
  }): Promise<RefundCreateResult>;

  /** Must CAS the version and append audit in the same transaction. */
  compareAndSwapWithAudit(input: {
    readonly tenantId: string;
    readonly refundRequestId: string;
    readonly expectedVersion: number;
    readonly nextRequest: SubscriptionRefundRequest;
    readonly auditEvent: SubscriptionRefundAuditEvent;
  }): Promise<boolean>;
}

export interface SubscriptionRefundUnitOfWork {
  transaction<T>(
    tenantId: string,
    work: (tx: SubscriptionRefundTransaction) => Promise<T>
  ): Promise<T>;
}

export class SubscriptionRefundRepositoryBoundaryError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "SubscriptionRefundRepositoryBoundaryError";
  }
}
