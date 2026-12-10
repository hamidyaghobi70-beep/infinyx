/**
 * RINOVYX subscription lifecycle domain.
 *
 * Pure transition logic only. It does not persist state, verify payments,
 * issue invoices, or grant runtime entitlements. Callers must supply a
 * payment verification result produced by the trusted billing boundary.
 */

export type SubscriptionStatus =
  | "pending_payment"
  | "active"
  | "past_due"
  | "cancel_scheduled"
  | "cancelled"
  | "expired"
  | "suspended";

export interface SubscriptionRecord {
  readonly subscriptionId: string;
  readonly storeId: string;
  readonly planVersionId: string;
  readonly priceVersionId: string;
  readonly status: SubscriptionStatus;
  readonly currentPeriodStart: string | null;
  readonly currentPeriodEnd: string | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly version: number;
  readonly updatedAt: string;
}

export interface VerifiedSubscriptionPayment {
  /** Must be created by the trusted billing/reconciliation adapter. */
  readonly verificationSource: "trusted_billing_boundary";
  readonly paymentReference: string;
  readonly verifiedAt: string;
  readonly paidThrough: string;
}

export type SubscriptionCommand =
  | {
      readonly type: "confirm_initial_payment";
      readonly expectedVersion: number;
      readonly payment: VerifiedSubscriptionPayment;
    }
  | {
      readonly type: "confirm_renewal_payment";
      readonly expectedVersion: number;
      readonly payment: VerifiedSubscriptionPayment;
    }
  | {
      readonly type: "mark_past_due";
      readonly expectedVersion: number;
      readonly occurredAt: string;
    }
  | {
      readonly type: "schedule_cancellation";
      readonly expectedVersion: number;
      readonly occurredAt: string;
    }
  | {
      readonly type: "cancel_immediately";
      readonly expectedVersion: number;
      readonly occurredAt: string;
    }
  | {
      readonly type: "expire";
      readonly expectedVersion: number;
      readonly occurredAt: string;
    }
  | {
      readonly type: "suspend";
      readonly expectedVersion: number;
      readonly occurredAt: string;
    };

export type SubscriptionTransitionErrorCode =
  | "invalid_record"
  | "version_conflict"
  | "invalid_timestamp"
  | "invalid_payment_evidence"
  | "invalid_transition"
  | "period_not_elapsed";

export class SubscriptionTransitionError extends Error {
  public readonly code: SubscriptionTransitionErrorCode;

  public constructor(code: SubscriptionTransitionErrorCode) {
    super(`Subscription transition rejected: ${code}`);
    this.name = "SubscriptionTransitionError";
    this.code = code;
  }
}

function validId(value: string): boolean {
  return value.trim().length > 0 && value.length <= 256;
}

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new SubscriptionTransitionError("invalid_timestamp");
  }
  return parsed;
}

function validateRecord(record: SubscriptionRecord): void {
  if (
    !validId(record.subscriptionId) ||
    !validId(record.storeId) ||
    !validId(record.planVersionId) ||
    !validId(record.priceVersionId) ||
    !Number.isSafeInteger(record.version) ||
    record.version < 0 ||
    !Number.isFinite(Date.parse(record.updatedAt))
  ) {
    throw new SubscriptionTransitionError("invalid_record");
  }

  if ((record.currentPeriodStart === null) !== (record.currentPeriodEnd === null)) {
    throw new SubscriptionTransitionError("invalid_record");
  }

  if (record.currentPeriodStart !== null && record.currentPeriodEnd !== null) {
    if (timestamp(record.currentPeriodEnd) <= timestamp(record.currentPeriodStart)) {
      throw new SubscriptionTransitionError("invalid_record");
    }
  }
}

function validatePayment(payment: VerifiedSubscriptionPayment): void {
  if (
    payment.verificationSource !== "trusted_billing_boundary" ||
    !validId(payment.paymentReference)
  ) {
    throw new SubscriptionTransitionError("invalid_payment_evidence");
  }

  const verifiedAt = timestamp(payment.verifiedAt);
  const paidThrough = timestamp(payment.paidThrough);
  if (paidThrough <= verifiedAt) {
    throw new SubscriptionTransitionError("invalid_payment_evidence");
  }
}

function replace(
  record: SubscriptionRecord,
  changes: Partial<Omit<SubscriptionRecord, "subscriptionId" | "storeId" | "version">>,
  occurredAt: string
): SubscriptionRecord {
  timestamp(occurredAt);
  return Object.freeze({
    ...record,
    ...changes,
    version: record.version + 1,
    updatedAt: occurredAt
  });
}

/**
 * Apply one optimistic-concurrency-fenced lifecycle command.
 * The persistence adapter must commit the returned record atomically with
 * its audit event and must reject stale versions at the database boundary.
 */
export function transitionSubscription(
  record: SubscriptionRecord,
  command: SubscriptionCommand
): SubscriptionRecord {
  validateRecord(record);

  if (command.expectedVersion !== record.version) {
    throw new SubscriptionTransitionError("version_conflict");
  }

  switch (command.type) {
    case "confirm_initial_payment": {
      if (record.status !== "pending_payment") {
        throw new SubscriptionTransitionError("invalid_transition");
      }
      validatePayment(command.payment);
      return replace(record, {
        status: "active",
        currentPeriodStart: command.payment.verifiedAt,
        currentPeriodEnd: command.payment.paidThrough,
        cancelAtPeriodEnd: false
      }, command.payment.verifiedAt);
    }

    case "confirm_renewal_payment": {
      if (record.status !== "active" && record.status !== "past_due" &&
          record.status !== "cancel_scheduled") {
        throw new SubscriptionTransitionError("invalid_transition");
      }
      validatePayment(command.payment);
      if (record.currentPeriodEnd !== null &&
          timestamp(command.payment.paidThrough) <= timestamp(record.currentPeriodEnd)) {
        throw new SubscriptionTransitionError("invalid_payment_evidence");
      }
      return replace(record, {
        status: "active",
        currentPeriodStart: record.currentPeriodEnd ?? command.payment.verifiedAt,
        currentPeriodEnd: command.payment.paidThrough,
        cancelAtPeriodEnd: false
      }, command.payment.verifiedAt);
    }

    case "mark_past_due": {
      if (record.status !== "active" && record.status !== "cancel_scheduled") {
        throw new SubscriptionTransitionError("invalid_transition");
      }
      // A failed renewal must not silently erase a previously scheduled
      // end-of-period cancellation. Keep the cancellation intent as an
      // independent flag while exposing the past-due payment state.
      return replace(record, { status: "past_due" }, command.occurredAt);
    }

    case "schedule_cancellation": {
      if (record.status !== "active" || record.currentPeriodEnd === null) {
        throw new SubscriptionTransitionError("invalid_transition");
      }
      return replace(record, {
        status: "cancel_scheduled",
        cancelAtPeriodEnd: true
      }, command.occurredAt);
    }

    case "cancel_immediately": {
      if (record.status === "cancelled" || record.status === "expired") {
        throw new SubscriptionTransitionError("invalid_transition");
      }
      return replace(record, {
        status: "cancelled",
        cancelAtPeriodEnd: false
      }, command.occurredAt);
    }

    case "expire": {
      if (
        record.status !== "active" &&
        record.status !== "past_due" &&
        record.status !== "cancel_scheduled"
      ) {
        throw new SubscriptionTransitionError("invalid_transition");
      }
      if (record.currentPeriodEnd === null ||
          timestamp(command.occurredAt) < timestamp(record.currentPeriodEnd)) {
        throw new SubscriptionTransitionError("period_not_elapsed");
      }
      return replace(record, {
        status: "expired",
        cancelAtPeriodEnd: false
      }, command.occurredAt);
    }

    case "suspend": {
      if (record.status !== "active" && record.status !== "past_due" &&
          record.status !== "cancel_scheduled") {
        throw new SubscriptionTransitionError("invalid_transition");
      }
      return replace(record, {
        status: "suspended",
        cancelAtPeriodEnd: false
      }, command.occurredAt);
    }
  }
}
