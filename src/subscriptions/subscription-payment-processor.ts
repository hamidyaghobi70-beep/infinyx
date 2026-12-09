/**
 * Atomic subscription payment application service.
 *
 * This is a persistence port + orchestration contract, not a live provider
 * integration. The concrete adapter must implement every method on the same
 * tenant-scoped database transaction and enforce provider-event uniqueness.
 */

import {
  SubscriptionTransitionError,
  transitionSubscription,
  type SubscriptionRecord
} from "./subscription-lifecycle.js";
import type {
  SubscriptionActor,
  SubscriptionAuditEvent
} from "./subscription-repository.js";
import {
  reconcileSubscriptionPayment,
  type IssuedSubscriptionInvoiceSnapshot,
  type TrustedSubscriptionPaymentEvent
} from "./subscription-payment-reconciliation.js";

export type PersistedPaymentEventState =
  | "received"
  | "verified"
  | "rejected"
  | "review_required"
  | "reversed"
  | "unknown_outcome";

export interface PaymentEventIdentity {
  readonly providerNamespace: string;
  readonly providerAccountRef: string;
  readonly providerEventId: string;
}

export interface PaymentEventClaim {
  /** Tenant persisted with the globally unique provider-event identity. */
  readonly tenantId: string;
  readonly paymentEventId: string;
  readonly payloadMatches: boolean;
  readonly state: PersistedPaymentEventState;
}

export interface SubscriptionPaymentTransaction {
  /**
   * Must atomically INSERT a received event under a unique
   * (provider_namespace, provider_account_ref, provider_event_id) key.
   * On conflict, return the existing event and whether its immutable payload
   * matches this request. Never overwrite the existing payload.
   */
  claimProviderEvent(input: {
    readonly paymentEventId: string;
    readonly tenantId: string;
    readonly event: TrustedSubscriptionPaymentEvent;
  }): Promise<{ readonly claimed: true } | { readonly claimed: false; readonly existing: PaymentEventClaim }>;

  getInvoice(tenantId: string, invoiceId: string): Promise<IssuedSubscriptionInvoiceSnapshot | null>;

  getSubscription(tenantId: string, subscriptionId: string): Promise<SubscriptionRecord | null>;

  /** Conditional issued -> paid update, in this transaction. */
  markInvoicePaid(input: {
    readonly tenantId: string;
    readonly invoiceId: string;
    readonly expectedStatus: "issued";
    readonly paymentEventId: string;
    readonly paidAt: string;
  }): Promise<boolean>;

  /** Update the already-claimed event state; must not change event identity. */
  setPaymentEventState(input: {
    readonly tenantId: string;
    readonly paymentEventId: string;
    readonly state: PersistedPaymentEventState;
    readonly verifiedAt: string | null;
  }): Promise<void>;

  /** Subscription update and immutable audit append must be atomic. */
  compareAndSwapSubscriptionWithAudit(input: {
    readonly tenantId: string;
    readonly expectedVersion: number;
    readonly nextRecord: SubscriptionRecord;
    readonly auditEvent: SubscriptionAuditEvent;
  }): Promise<boolean>;
}

export interface SubscriptionPaymentUnitOfWork {
  transaction<T>(
    tenantId: string,
    work: (tx: SubscriptionPaymentTransaction) => Promise<T>
  ): Promise<T>;
}

export interface ProcessSubscriptionPaymentInput {
  readonly authenticatedTenantId: string;
  readonly paymentEventId: string;
  readonly auditEventId: string;
  readonly correlationId: string;
  readonly actor: SubscriptionActor;
  readonly event: TrustedSubscriptionPaymentEvent;
}

export type ProcessSubscriptionPaymentResult =
  | { readonly status: "activated_or_renewed"; readonly subscription: SubscriptionRecord }
  | { readonly status: "payment_verified_activation_blocked"; readonly reason: "subscription_not_eligible" }
  | { readonly status: "duplicate_event"; readonly existingState: PersistedPaymentEventState }
  | { readonly status: "provider_event_identity_conflict" }
  | { readonly status: "rejected"; readonly reason: string }
  | { readonly status: "financial_event_review_required"; readonly eventType: "payment_reversed" | "payment_refunded" }
  | { readonly status: "invoice_already_paid_review_required" }
  | { readonly status: "invoice_not_found" };

export class RetryableSubscriptionPaymentError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "RetryableSubscriptionPaymentError";
  }
}

function requireId(value: string): void {
  if (value.trim().length === 0 || value.length > 256) {
    throw new TypeError("Invalid subscription payment processing identifier");
  }
}

function requireUuid(value: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) {
    throw new TypeError("Subscription payment and audit event IDs must be UUIDs");
  }
}

/**
 * Claim, reconcile, mark invoice paid, and transition the subscription in one
 * tenant transaction. A duplicate provider event never repeats side effects.
 */
export async function processSubscriptionPayment(
  unitOfWork: SubscriptionPaymentUnitOfWork,
  input: ProcessSubscriptionPaymentInput
): Promise<ProcessSubscriptionPaymentResult> {
  requireId(input.authenticatedTenantId);
  requireId(input.paymentEventId);
  requireId(input.auditEventId);
  requireUuid(input.paymentEventId);
  requireUuid(input.auditEventId);
  requireId(input.correlationId);
  requireId(input.actor.actorId);

  if (input.event.tenantId !== input.authenticatedTenantId) {
    return { status: "rejected", reason: "tenant_mismatch" };
  }

  return unitOfWork.transaction(input.authenticatedTenantId, async (tx) => {
    const claim = await tx.claimProviderEvent({
      paymentEventId: input.paymentEventId,
      tenantId: input.authenticatedTenantId,
      event: input.event
    });

    if (!claim.claimed) {
      if (claim.existing.tenantId !== input.authenticatedTenantId ||
          !claim.existing.payloadMatches) {
        return { status: "provider_event_identity_conflict" } as const;
      }
      return {
        status: "duplicate_event",
        existingState: claim.existing.state
      } as const;
    }

    if (input.event.eventType === "payment_reversed" ||
        input.event.eventType === "payment_refunded") {
      const authenticated = input.event.authenticity === "verified";
      await tx.setPaymentEventState({
        tenantId: input.authenticatedTenantId,
        paymentEventId: input.paymentEventId,
        state: authenticated ? "review_required" : "rejected",
        verifiedAt: authenticated ? input.event.verifiedAt : null
      });
      if (authenticated) {
        return {
          status: "financial_event_review_required",
          eventType: input.event.eventType
        } as const;
      }
      return { status: "rejected", reason: "event_not_authenticated" } as const;
    }

    const invoice = await tx.getInvoice(
      input.authenticatedTenantId,
      input.event.invoiceId
    );

    if (!invoice) {
      await tx.setPaymentEventState({
        tenantId: input.authenticatedTenantId,
        paymentEventId: input.paymentEventId,
        state: "rejected",
        verifiedAt: null
      });
      return { status: "invoice_not_found" } as const;
    }

    const reconciliation = reconcileSubscriptionPayment({
      authenticatedTenantId: input.authenticatedTenantId,
      event: input.event,
      invoice
    });

    if (reconciliation.kind === "rejected") {
      await tx.setPaymentEventState({
        tenantId: input.authenticatedTenantId,
        paymentEventId: input.paymentEventId,
        state: "rejected",
        verifiedAt: null
      });
      return { status: "rejected", reason: reconciliation.reason } as const;
    }

    if (reconciliation.kind === "already_paid") {
      await tx.setPaymentEventState({
        tenantId: input.authenticatedTenantId,
        paymentEventId: input.paymentEventId,
        state: "verified",
        verifiedAt: input.event.verifiedAt
      });
      return { status: "invoice_already_paid_review_required" } as const;
    }

    const paid = await tx.markInvoicePaid({
      tenantId: input.authenticatedTenantId,
      invoiceId: invoice.invoiceId,
      expectedStatus: "issued",
      paymentEventId: input.paymentEventId,
      paidAt: reconciliation.evidence.verifiedAt
    });

    if (!paid) {
      throw new RetryableSubscriptionPaymentError(
        "Invoice state changed during payment reconciliation; retry transaction"
      );
    }

    await tx.setPaymentEventState({
      tenantId: input.authenticatedTenantId,
      paymentEventId: input.paymentEventId,
      state: "verified",
      verifiedAt: reconciliation.evidence.verifiedAt
    });

    const subscription = await tx.getSubscription(
      input.authenticatedTenantId,
      invoice.subscriptionId
    );

    if (!subscription || subscription.storeId !== input.authenticatedTenantId) {
      return {
        status: "payment_verified_activation_blocked",
        reason: "subscription_not_eligible"
      } as const;
    }

    const command = subscription.status === "pending_payment"
      ? {
          type: "confirm_initial_payment" as const,
          expectedVersion: subscription.version,
          payment: reconciliation.evidence
        }
      : {
          type: "confirm_renewal_payment" as const,
          expectedVersion: subscription.version,
          payment: reconciliation.evidence
        };

    let nextRecord: SubscriptionRecord;
    try {
      nextRecord = transitionSubscription(subscription, command);
    } catch (error) {
      if (error instanceof SubscriptionTransitionError &&
          error.code === "invalid_transition") {
        // Payment and invoice are still durably recorded. Activation is
        // intentionally blocked for manual/platform reconciliation.
        return {
          status: "payment_verified_activation_blocked",
          reason: "subscription_not_eligible"
        } as const;
      }
      throw error;
    }

    const auditEvent: SubscriptionAuditEvent = Object.freeze({
      eventId: input.auditEventId,
      tenantId: input.authenticatedTenantId,
      subscriptionId: subscription.subscriptionId,
      actor: Object.freeze({ ...input.actor }),
      action: command.type,
      previousVersion: subscription.version,
      resultingVersion: nextRecord.version,
      occurredAt: reconciliation.evidence.verifiedAt,
      correlationId: input.correlationId
    });

    const updated = await tx.compareAndSwapSubscriptionWithAudit({
      tenantId: input.authenticatedTenantId,
      expectedVersion: subscription.version,
      nextRecord,
      auditEvent
    });

    if (!updated) {
      throw new RetryableSubscriptionPaymentError(
        "Subscription version conflict; retry transaction"
      );
    }

    return {
      status: "activated_or_renewed",
      subscription: nextRecord
    } as const;
  });
}
