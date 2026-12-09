import { describe, expect, it } from "vitest";
import {
  SubscriptionTransitionError,
  transitionSubscription,
  type SubscriptionRecord,
  type VerifiedSubscriptionPayment
} from "../../src/subscriptions/subscription-lifecycle.js";

const BASE: SubscriptionRecord = {
  subscriptionId: "sub-1",
  storeId: "store-1",
  planVersionId: "basic-v1",
  priceVersionId: "price-v1",
  status: "pending_payment",
  currentPeriodStart: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  version: 0,
  updatedAt: "2026-12-01T00:00:00.000Z"
};

const PAYMENT: VerifiedSubscriptionPayment = {
  verificationSource: "trusted_billing_boundary",
  paymentReference: "payment-verified-1",
  verifiedAt: "2026-12-09T12:00:00.000Z",
  paidThrough: "2027-01-09T12:00:00.000Z"
};

describe("RINOVYX subscription lifecycle", () => {
  it("does not activate a pending subscription without trusted verified payment", () => {
    expect(() => transitionSubscription(BASE, {
      type: "confirm_initial_payment",
      expectedVersion: 0,
      payment: { ...PAYMENT, verificationSource: "client_callback" as unknown as "trusted_billing_boundary" }
    })).toThrow(SubscriptionTransitionError);
  });

  it("activates only after verified initial payment and increments version", () => {
    const active = transitionSubscription(BASE, {
      type: "confirm_initial_payment",
      expectedVersion: 0,
      payment: PAYMENT
    });

    expect(active.status).toBe("active");
    expect(active.currentPeriodEnd).toBe(PAYMENT.paidThrough);
    expect(active.version).toBe(1);
    expect(Object.isFrozen(active)).toBe(true);
  });

  it("rejects stale commands using optimistic version fencing", () => {
    expect(() => transitionSubscription(BASE, {
      type: "confirm_initial_payment",
      expectedVersion: 1,
      payment: PAYMENT
    })).toThrowError(expect.objectContaining({ code: "version_conflict" }));
  });

  it("rejects malformed or non-positive payment periods", () => {
    expect(() => transitionSubscription(BASE, {
      type: "confirm_initial_payment",
      expectedVersion: 0,
      payment: { ...PAYMENT, paidThrough: PAYMENT.verifiedAt }
    })).toThrowError(expect.objectContaining({ code: "invalid_payment_evidence" }));
  });


  it("preserves a scheduled cancellation when a renewal becomes past due", () => {
    const active = transitionSubscription(BASE, {
      type: "confirm_initial_payment",
      expectedVersion: 0,
      payment: PAYMENT
    });
    const scheduled = transitionSubscription(active, {
      type: "schedule_cancellation",
      expectedVersion: 1,
      occurredAt: "2026-12-10T12:00:00.000Z"
    });
    const pastDue = transitionSubscription(scheduled, {
      type: "mark_past_due",
      expectedVersion: 2,
      occurredAt: "2027-01-10T00:00:00.000Z"
    });

    expect(pastDue.status).toBe("past_due");
    expect(pastDue.cancelAtPeriodEnd).toBe(true);
    expect(pastDue.currentPeriodEnd).toBe(PAYMENT.paidThrough);
    expect(pastDue.version).toBe(3);
  });

  it("supports scheduled cancellation without deleting the paid period", () => {
    const active = transitionSubscription(BASE, {
      type: "confirm_initial_payment",
      expectedVersion: 0,
      payment: PAYMENT
    });
    const scheduled = transitionSubscription(active, {
      type: "schedule_cancellation",
      expectedVersion: 1,
      occurredAt: "2026-12-10T12:00:00.000Z"
    });

    expect(scheduled.status).toBe("cancel_scheduled");
    expect(scheduled.cancelAtPeriodEnd).toBe(true);
    expect(scheduled.currentPeriodEnd).toBe(PAYMENT.paidThrough);
  });

  it("does not expire a subscription before its period ends", () => {
    const active = transitionSubscription(BASE, {
      type: "confirm_initial_payment",
      expectedVersion: 0,
      payment: PAYMENT
    });

    expect(() => transitionSubscription(active, {
      type: "expire",
      expectedVersion: 1,
      occurredAt: "2027-01-09T11:59:59.999Z"
    })).toThrowError(expect.objectContaining({ code: "period_not_elapsed" }));
  });

  it("expires only at or after the paid-through boundary", () => {
    const active = transitionSubscription(BASE, {
      type: "confirm_initial_payment",
      expectedVersion: 0,
      payment: PAYMENT
    });
    const expired = transitionSubscription(active, {
      type: "expire",
      expectedVersion: 1,
      occurredAt: PAYMENT.paidThrough
    });

    expect(expired.status).toBe("expired");
    expect(expired.version).toBe(2);
  });

  it("keeps subscription suspension separate from commission suspension data", () => {
    const active = transitionSubscription(BASE, {
      type: "confirm_initial_payment",
      expectedVersion: 0,
      payment: PAYMENT
    });
    const suspended = transitionSubscription(active, {
      type: "suspend",
      expectedVersion: 1,
      occurredAt: "2026-12-10T12:00:00.000Z"
    });

    expect(suspended.status).toBe("suspended");
    expect(suspended.subscriptionId).toBe(BASE.subscriptionId);
  });

  it("does not permit renewal to shorten an existing paid period", () => {
    const active = transitionSubscription(BASE, {
      type: "confirm_initial_payment",
      expectedVersion: 0,
      payment: PAYMENT
    });

    expect(() => transitionSubscription(active, {
      type: "confirm_renewal_payment",
      expectedVersion: 1,
      payment: { ...PAYMENT, paidThrough: "2027-01-01T00:00:00.000Z" }
    })).toThrowError(expect.objectContaining({ code: "invalid_payment_evidence" }));
  });
});
