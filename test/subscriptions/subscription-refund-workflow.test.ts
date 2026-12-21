import { describe, expect, it } from "vitest";
import {
  SubscriptionRefundTransitionError,
  transitionSubscriptionRefund,
  type SubscriptionRefundRequest
} from "../../src/subscriptions/subscription-refund-workflow.js";

const base: SubscriptionRefundRequest = Object.freeze({
  refundRequestId: "refund-001",
  tenantId: "tenant-a",
  invoiceId: "invoice-001",
  originalPaymentEventId: "payment-event-001",
  providerNamespace: "provider-x",
  providerAccountRef: "merchant-a",
  amountMinorUnits: "2500",
  originalPaymentAmountMinorUnits: "10000",
  currencyCode: "IRR",
  status: "requested",
  providerRefundReference: null,
  version: 0,
  createdAt: "2026-12-10T10:00:00.000Z",
  updatedAt: "2026-12-10T10:00:00.000Z"
});

describe("subscription refund request workflow", () => {
  it("approves a request without initiating provider handoff", () => {
    const next = transitionSubscriptionRefund(base, {
      type: "approve", expectedVersion: 0, occurredAt: "2026-12-10T10:01:00.000Z"
    });
    expect(next.status).toBe("approved");
    expect(next.version).toBe(1);
    expect(next.providerRefundReference).toBeNull();
  });

  it("requires approval before handoff can be marked started", () => {
    expect(() => transitionSubscriptionRefund(base, {
      type: "begin_handoff", expectedVersion: 0, occurredAt: "2026-12-10T10:01:00.000Z"
    })).toThrowError(new SubscriptionRefundTransitionError("invalid_transition"));
  });

  it("keeps uncertain handoff outcome explicit and permits later trusted reconciliation", () => {
    const approved = transitionSubscriptionRefund(base, {
      type: "approve", expectedVersion: 0, occurredAt: "2026-12-10T10:01:00.000Z"
    });
    const started = transitionSubscriptionRefund(approved, {
      type: "begin_handoff", expectedVersion: 1, occurredAt: "2026-12-10T10:02:00.000Z"
    });
    const unknown = transitionSubscriptionRefund(started, {
      type: "mark_unknown_outcome", expectedVersion: 2, occurredAt: "2026-12-10T10:03:00.000Z"
    });
    const reconciled = transitionSubscriptionRefund(unknown, {
      type: "record_provider_result",
      expectedVersion: 3,
      occurredAt: "2026-12-10T10:04:00.000Z",
      providerResult: {
        source: "trusted_provider_boundary",
        outcome: "succeeded",
        providerRefundReference: "provider-refund-1",
        amountMinorUnits: "2500",
        currencyCode: "IRR"
      }
    });
    expect(reconciled.status).toBe("succeeded");
    expect(reconciled.providerRefundReference).toBe("provider-refund-1");
    expect(reconciled.version).toBe(4);
  });

  it("rejects provider evidence with mismatched amount or currency", () => {
    const approved = transitionSubscriptionRefund(base, {
      type: "approve", expectedVersion: 0, occurredAt: "2026-12-10T10:01:00.000Z"
    });
    const started = transitionSubscriptionRefund(approved, {
      type: "begin_handoff", expectedVersion: 1, occurredAt: "2026-12-10T10:02:00.000Z"
    });
    expect(() => transitionSubscriptionRefund(started, {
      type: "record_provider_result",
      expectedVersion: 2,
      occurredAt: "2026-12-10T10:03:00.000Z",
      providerResult: {
        source: "trusted_provider_boundary",
        outcome: "succeeded",
        providerRefundReference: "provider-refund-1",
        amountMinorUnits: "2501",
        currencyCode: "IRR"
      }
    })).toThrowError(new SubscriptionRefundTransitionError("invalid_provider_evidence"));
  });

  it("rejects stale versions and prevents changes after a terminal result", () => {
    const rejected = transitionSubscriptionRefund(base, {
      type: "reject", expectedVersion: 0, occurredAt: "2026-12-10T10:01:00.000Z"
    });
    expect(() => transitionSubscriptionRefund(rejected, {
      type: "approve", expectedVersion: 0, occurredAt: "2026-12-10T10:02:00.000Z"
    })).toThrowError(new SubscriptionRefundTransitionError("version_conflict"));
    expect(() => transitionSubscriptionRefund(rejected, {
      type: "cancel", expectedVersion: 1, occurredAt: "2026-12-10T10:02:00.000Z"
    })).toThrowError(new SubscriptionRefundTransitionError("invalid_transition"));
  });

  it("does not allow a request amount above the original payment", () => {
    expect(() => transitionSubscriptionRefund({
      ...base, amountMinorUnits: "10001"
    }, {
      type: "approve", expectedVersion: 0, occurredAt: "2026-12-10T10:01:00.000Z"
    })).toThrowError(new SubscriptionRefundTransitionError("invalid_record"));
  });
});
