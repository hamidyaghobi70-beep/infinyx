/**
 * Pure subscription refund-request workflow.
 *
 * This module records workflow decisions only. It never calls a provider,
 * moves money, changes an invoice/subscription, or writes to the commission
 * ledger. A persistence boundary must enforce tenant scope, idempotency,
 * immutable audit history, and serialized cumulative-refund limits.
 */

export type SubscriptionRefundStatus =
  | "requested"
  | "approved"
  | "rejected"
  | "handoff_started"
  | "unknown_outcome"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface SubscriptionRefundRequest {
  readonly refundRequestId: string;
  readonly tenantId: string;
  readonly invoiceId: string;
  readonly originalPaymentEventId: string;
  readonly providerNamespace: string;
  readonly providerAccountRef: string;
  readonly amountMinorUnits: string;
  readonly originalPaymentAmountMinorUnits: string;
  readonly currencyCode: string;
  readonly status: SubscriptionRefundStatus;
  readonly providerRefundReference: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type SubscriptionRefundCommand =
  | { readonly type: "approve"; readonly expectedVersion: number; readonly occurredAt: string }
  | { readonly type: "reject"; readonly expectedVersion: number; readonly occurredAt: string }
  | { readonly type: "cancel"; readonly expectedVersion: number; readonly occurredAt: string }
  | { readonly type: "begin_handoff"; readonly expectedVersion: number; readonly occurredAt: string }
  | { readonly type: "mark_unknown_outcome"; readonly expectedVersion: number; readonly occurredAt: string }
  | {
      readonly type: "record_provider_result";
      readonly expectedVersion: number;
      readonly occurredAt: string;
      readonly providerResult: {
        readonly source: "trusted_provider_boundary";
        readonly outcome: "succeeded" | "failed";
        readonly providerRefundReference: string;
        readonly amountMinorUnits: string;
        readonly currencyCode: string;
      };
    };

export type SubscriptionRefundErrorCode =
  | "invalid_record"
  | "version_conflict"
  | "invalid_timestamp"
  | "invalid_transition"
  | "invalid_provider_evidence";

export class SubscriptionRefundTransitionError extends Error {
  public readonly code: SubscriptionRefundErrorCode;

  public constructor(code: SubscriptionRefundErrorCode) {
    super(`Subscription refund transition rejected: ${code}`);
    this.name = "SubscriptionRefundTransitionError";
    this.code = code;
  }
}

function validId(value: string): boolean {
  return value.trim().length > 0 && value.length <= 256;
}

function parseAmount(value: string): bigint | null {
  if (!/^[1-9][0-9]*$/u.test(value)) return null;
  try { return BigInt(value); } catch { return null; }
}

function validTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

function validateRecord(record: SubscriptionRefundRequest): void {
  const amount = parseAmount(record.amountMinorUnits);
  const original = parseAmount(record.originalPaymentAmountMinorUnits);
  if (!validId(record.refundRequestId) || !validId(record.tenantId) ||
      !validId(record.invoiceId) || !validId(record.originalPaymentEventId) ||
      !validId(record.providerNamespace) || !validId(record.providerAccountRef) ||
      !/^[A-Z]{3}$/u.test(record.currencyCode) ||
      amount === null || original === null || amount > original ||
      !Number.isSafeInteger(record.version) || record.version < 0 ||
      !validTimestamp(record.createdAt) || !validTimestamp(record.updatedAt) ||
      (record.providerRefundReference !== null &&
       !validId(record.providerRefundReference))) {
    throw new SubscriptionRefundTransitionError("invalid_record");
  }
}

function replace(
  record: SubscriptionRefundRequest,
  changes: Partial<Omit<SubscriptionRefundRequest,
    "refundRequestId" | "tenantId" | "invoiceId" | "originalPaymentEventId" |
    "providerNamespace" | "providerAccountRef" | "amountMinorUnits" |
    "originalPaymentAmountMinorUnits" | "currencyCode" | "version" | "createdAt">>,
  occurredAt: string
): SubscriptionRefundRequest {
  if (!validTimestamp(occurredAt)) {
    throw new SubscriptionRefundTransitionError("invalid_timestamp");
  }
  return Object.freeze({
    ...record,
    ...changes,
    version: record.version + 1,
    updatedAt: occurredAt
  });
}

/**
 * Apply one version-fenced workflow decision. The provider result branch
 * accepts evidence only from an internal trusted boundary; the literal type
 * is not itself cryptographic verification.
 */
export function transitionSubscriptionRefund(
  record: SubscriptionRefundRequest,
  command: SubscriptionRefundCommand
): SubscriptionRefundRequest {
  validateRecord(record);
  if (command.expectedVersion !== record.version) {
    throw new SubscriptionRefundTransitionError("version_conflict");
  }

  switch (command.type) {
    case "approve":
      if (record.status !== "requested") throw new SubscriptionRefundTransitionError("invalid_transition");
      return replace(record, { status: "approved" }, command.occurredAt);

    case "reject":
      if (record.status !== "requested") throw new SubscriptionRefundTransitionError("invalid_transition");
      return replace(record, { status: "rejected" }, command.occurredAt);

    case "cancel":
      if (record.status !== "requested" && record.status !== "approved") {
        throw new SubscriptionRefundTransitionError("invalid_transition");
      }
      return replace(record, { status: "cancelled" }, command.occurredAt);

    case "begin_handoff":
      if (record.status !== "approved") throw new SubscriptionRefundTransitionError("invalid_transition");
      return replace(record, { status: "handoff_started" }, command.occurredAt);

    case "mark_unknown_outcome":
      if (record.status !== "handoff_started") throw new SubscriptionRefundTransitionError("invalid_transition");
      return replace(record, { status: "unknown_outcome" }, command.occurredAt);

    case "record_provider_result": {
      if (record.status !== "handoff_started" && record.status !== "unknown_outcome") {
        throw new SubscriptionRefundTransitionError("invalid_transition");
      }
      const result = command.providerResult;
      const amount = parseAmount(result.amountMinorUnits);
      if (result.source !== "trusted_provider_boundary" ||
          !validId(result.providerRefundReference) ||
          amount === null ||
          amount.toString() !== record.amountMinorUnits ||
          result.currencyCode !== record.currencyCode) {
        throw new SubscriptionRefundTransitionError("invalid_provider_evidence");
      }
      return replace(record, {
        status: result.outcome,
        providerRefundReference: result.providerRefundReference
      }, command.occurredAt);
    }
  }
}
