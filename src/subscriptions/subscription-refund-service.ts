/**
 * Application boundary for creating subscription refund requests.
 *
 * This service reserves amounts and records intent only. It never contacts a
 * provider, mutates an invoice/subscription, or writes to the commission ledger.
 */
import { createHash } from "node:crypto";
import type { SubscriptionActor } from "./subscription-repository.js";
import type { SubscriptionRefundRequest } from "./subscription-refund-workflow.js";
import {
  SubscriptionRefundRepositoryBoundaryError,
  type SubscriptionRefundUnitOfWork
} from "./subscription-refund-repository.js";

export interface CreateSubscriptionRefundRequestInput {
  readonly authenticatedTenantId: string;
  readonly refundRequestId: string;
  readonly auditEventId: string;
  readonly invoiceId: string;
  readonly originalPaymentEventId: string;
  readonly amountMinorUnits: string;
  readonly currencyCode: string;
  readonly idempotencyKey: string;
  readonly correlationId: string;
  readonly actor: SubscriptionActor;
  readonly occurredAt: string;
}

export type CreateSubscriptionRefundRequestResult =
  | { readonly status: "created"; readonly request: SubscriptionRefundRequest }
  | { readonly status: "idempotent_replay"; readonly request: SubscriptionRefundRequest }
  | { readonly status: "idempotency_conflict" }
  | { readonly status: "original_payment_not_found" }
  | { readonly status: "original_payment_mismatch" }
  | { readonly status: "refund_limit_exceeded" };

function requireText(value: string, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 256) {
    throw new TypeError(`Invalid refund request ${field}`);
  }
}
function amount(value: string): bigint | null {
  if (!/^(0|[1-9][0-9]*)$/u.test(value)) return null;
  try { return BigInt(value); } catch { return null; }
}
function fingerprint(input: CreateSubscriptionRefundRequestInput): string {
  const canonical = JSON.stringify([
    input.authenticatedTenantId,
    input.invoiceId,
    input.originalPaymentEventId,
    input.amountMinorUnits,
    input.currencyCode
  ]);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export async function createSubscriptionRefundRequest(
  unitOfWork: SubscriptionRefundUnitOfWork,
  input: CreateSubscriptionRefundRequestInput
): Promise<CreateSubscriptionRefundRequestResult> {
  requireText(input.authenticatedTenantId, "tenant");
  requireText(input.refundRequestId, "request ID");
  requireText(input.auditEventId, "audit event ID");
  requireText(input.invoiceId, "invoice ID");
  requireText(input.originalPaymentEventId, "original payment event ID");
  requireText(input.idempotencyKey, "idempotency key");
  requireText(input.correlationId, "correlation ID");
  requireText(input.actor.actorId, "actor ID");
  if (!/^[A-Z]{3}$/u.test(input.currencyCode) ||
      amount(input.amountMinorUnits) === null ||
      amount(input.amountMinorUnits) === 0n ||
      !Number.isFinite(Date.parse(input.occurredAt))) {
    throw new TypeError("Invalid refund request amount, currency, or timestamp");
  }

  const payloadFingerprint = fingerprint(input);
  return unitOfWork.transaction(input.authenticatedTenantId, async tx => {
    const lookup = {
      tenantId: input.authenticatedTenantId,
      idempotencyKey: input.idempotencyKey
    };
    const existingBeforeLock = await tx.findByIdempotencyKey(lookup);
    if (existingBeforeLock) {
      return existingBeforeLock.payloadFingerprint === payloadFingerprint
        ? { status: "idempotent_replay", request: existingBeforeLock.request } as const
        : { status: "idempotency_conflict" } as const;
    }

    const paymentKey = {
      tenantId: input.authenticatedTenantId,
      invoiceId: input.invoiceId,
      paymentEventId: input.originalPaymentEventId
    };
    const payment = await tx.lockOriginalPayment(paymentKey);
    if (!payment) return { status: "original_payment_not_found" } as const;
    if (payment.tenantId !== input.authenticatedTenantId ||
        payment.invoiceId !== input.invoiceId ||
        payment.paymentEventId !== input.originalPaymentEventId ||
        payment.verificationState !== "verified" ||
        payment.currencyCode !== input.currencyCode) {
      return { status: "original_payment_mismatch" } as const;
    }
    requireText(payment.providerNamespace, "provider namespace");
    requireText(payment.providerAccountRef, "provider account");
    const originalAmount = amount(payment.amountMinorUnits);
    if (originalAmount === null || originalAmount === 0n) {
      throw new SubscriptionRefundRepositoryBoundaryError("Invalid original payment amount");
    }

    // Recheck after acquiring the payment lock to serialize same-payment requests.
    const existingAfterLock = await tx.findByIdempotencyKey(lookup);
    if (existingAfterLock) {
      return existingAfterLock.payloadFingerprint === payloadFingerprint
        ? { status: "idempotent_replay", request: existingAfterLock.request } as const
        : { status: "idempotency_conflict" } as const;
    }

    const reservedText = await tx.getReservedRefundTotal(paymentKey);
    const reserved = amount(reservedText);
    const requested = amount(input.amountMinorUnits);
    if (reserved === null || requested === null) {
      throw new SubscriptionRefundRepositoryBoundaryError("Invalid persisted refund reservation total");
    }
    if (reserved + requested > originalAmount) {
      return { status: "refund_limit_exceeded" } as const;
    }

    const request: SubscriptionRefundRequest = Object.freeze({
      refundRequestId: input.refundRequestId,
      tenantId: input.authenticatedTenantId,
      invoiceId: input.invoiceId,
      originalPaymentEventId: input.originalPaymentEventId,
      providerNamespace: payment.providerNamespace,
      providerAccountRef: payment.providerAccountRef,
      amountMinorUnits: input.amountMinorUnits,
      originalPaymentAmountMinorUnits: payment.amountMinorUnits,
      currencyCode: payment.currencyCode,
      status: "requested",
      providerRefundReference: null,
      version: 0,
      createdAt: input.occurredAt,
      updatedAt: input.occurredAt
    });
    const auditEvent = Object.freeze({
      eventId: input.auditEventId,
      tenantId: input.authenticatedTenantId,
      refundRequestId: input.refundRequestId,
      actor: Object.freeze({ ...input.actor }),
      action: "request" as const,
      previousVersion: -1,
      resultingVersion: 0,
      occurredAt: input.occurredAt,
      correlationId: input.correlationId
    });
    const created = await tx.createWithAudit({
      request,
      idempotencyKey: input.idempotencyKey,
      actor: input.actor,
      correlationId: input.correlationId,
      auditEvent,
      payloadFingerprint
    });
    if (created.status === "idempotent_replay") {
      return { status: "idempotent_replay", request: created.request } as const;
    }
    if (created.status === "idempotency_conflict") {
      return { status: "idempotency_conflict" } as const;
    }
    return { status: "created", request: created.request } as const;
  });
}
