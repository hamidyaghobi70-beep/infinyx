import { describe, expect, it, vi } from "vitest";
import {
  processSubscriptionPayment,
  RetryableSubscriptionPaymentError,
  type SubscriptionPaymentTransaction,
  type SubscriptionPaymentUnitOfWork
} from "../../src/subscriptions/subscription-payment-processor.js";
import type { SubscriptionRecord } from "../../src/subscriptions/subscription-lifecycle.js";
import type { TrustedSubscriptionPaymentEvent } from "../../src/subscriptions/subscription-payment-reconciliation.js";

const event: TrustedSubscriptionPaymentEvent = {
  tenantId: "tenant-a",
  providerNamespace: "provider-x",
  providerAccountRef: "merchant-a",
  providerEventId: "event-001",
  invoiceId: "invoice-001",
  eventType: "payment_succeeded",
  authenticity: "verified",
  amountMinorUnits: "125000",
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0,
  providerOccurredAt: "2026-12-10T09:00:00.000Z",
  verifiedAt: "2026-12-10T09:00:02.000Z"
};

const invoice = {
  tenantId: "tenant-a",
  invoiceId: "invoice-001",
  subscriptionId: "subscription-001",
  status: "issued" as const,
  totalMinorUnits: "125000",
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0,
  periodStart: "2026-12-10T09:00:00.000Z",
  periodEnd: "2027-01-10T09:00:00.000Z"
};

const subscription: SubscriptionRecord = {
  subscriptionId: "subscription-001",
  storeId: "tenant-a",
  planVersionId: "plan-v1",
  priceVersionId: "price-v1",
  status: "pending_payment",
  currentPeriodStart: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  version: 0,
  updatedAt: "2026-12-10T08:00:00.000Z"
};

function fixture(overrides: Partial<SubscriptionPaymentTransaction> = {}) {
  const tx: SubscriptionPaymentTransaction = {
    claimProviderEvent: vi.fn(async () => ({ claimed: true as const })),
    getInvoice: vi.fn(async () => invoice),
    getSubscription: vi.fn(async () => subscription),
    markInvoicePaid: vi.fn(async () => true),
    setPaymentEventState: vi.fn(async () => undefined),
    compareAndSwapSubscriptionWithAudit: vi.fn(async () => true),
    ...overrides
  };
  const unitOfWork: SubscriptionPaymentUnitOfWork = {
    transaction: vi.fn(async (_tenantId, work) => work(tx))
  };
  return { tx, unitOfWork };
}

const input = {
  authenticatedTenantId: "tenant-a",
  paymentEventId: "11111111-1111-4111-8111-111111111111",
  auditEventId: "22222222-2222-4222-8222-222222222222",
  correlationId: "correlation-001",
  actor: { actorId: "system-billing", actorType: "system" as const },
  event
};

describe("atomic subscription payment processor", () => {
  it("marks the invoice paid and activates the subscription in one unit of work", async () => {
    const { tx, unitOfWork } = fixture();
    const result = await processSubscriptionPayment(unitOfWork, input);

    expect(result.status).toBe("activated_or_renewed");
    expect(tx.markInvoicePaid).toHaveBeenCalledWith({
      tenantId: "tenant-a",
      invoiceId: "invoice-001",
      expectedStatus: "issued",
      paymentEventId: "11111111-1111-4111-8111-111111111111",
      paidAt: event.verifiedAt
    });
    expect(tx.setPaymentEventState).toHaveBeenCalledWith({
      tenantId: "tenant-a",
      paymentEventId: "11111111-1111-4111-8111-111111111111",
      state: "verified",
      verifiedAt: event.verifiedAt
    });
    expect(tx.compareAndSwapSubscriptionWithAudit).toHaveBeenCalledOnce();
  });

  it("does not repeat side effects for an identical provider event", async () => {
    const { tx, unitOfWork } = fixture({
      claimProviderEvent: vi.fn(async () => ({
        claimed: false as const,
        existing: {
          paymentEventId: "33333333-3333-4333-8333-333333333333",
          tenantId: "tenant-a",
          payloadMatches: true,
          state: "verified" as const
        }
      }))
    });
    const result = await processSubscriptionPayment(unitOfWork, input);

    expect(result).toEqual({
      status: "duplicate_event",
      existingState: "verified"
    });
    expect(tx.getInvoice).not.toHaveBeenCalled();
    expect(tx.markInvoicePaid).not.toHaveBeenCalled();
    expect(tx.compareAndSwapSubscriptionWithAudit).not.toHaveBeenCalled();
  });

  it("rejects provider identity reuse with a different immutable payload", async () => {
    const { unitOfWork } = fixture({
      claimProviderEvent: vi.fn(async () => ({
        claimed: false as const,
        existing: {
          paymentEventId: "33333333-3333-4333-8333-333333333333",
          tenantId: "tenant-a",
          payloadMatches: false,
          state: "verified" as const
        }
      }))
    });
    expect(await processSubscriptionPayment(unitOfWork, input)).toEqual({
      status: "provider_event_identity_conflict"
    });
  });

  it("quarantines an authenticated reversal without mutating invoice or subscription", async () => {
    const { tx, unitOfWork } = fixture();
    const reversal = { ...event, eventType: "payment_reversed" as const };
    const result = await processSubscriptionPayment(unitOfWork, { ...input, event: reversal });

    expect(result).toEqual({
      status: "financial_event_review_required",
      eventType: "payment_reversed"
    });
    expect(tx.setPaymentEventState).toHaveBeenCalledWith({
      tenantId: "tenant-a",
      paymentEventId: input.paymentEventId,
      state: "review_required",
      verifiedAt: reversal.verifiedAt
    });
    expect(tx.getInvoice).not.toHaveBeenCalled();
    expect(tx.markInvoicePaid).not.toHaveBeenCalled();
    expect(tx.getSubscription).not.toHaveBeenCalled();
    expect(tx.compareAndSwapSubscriptionWithAudit).not.toHaveBeenCalled();
  });

  it("quarantines an authenticated refund without mutating invoice or subscription", async () => {
    const { tx, unitOfWork } = fixture();
    const refund = { ...event, eventType: "payment_refunded" as const };
    const result = await processSubscriptionPayment(unitOfWork, { ...input, event: refund });

    expect(result).toEqual({
      status: "financial_event_review_required",
      eventType: "payment_refunded"
    });
    expect(tx.setPaymentEventState).toHaveBeenCalledWith({
      tenantId: "tenant-a",
      paymentEventId: input.paymentEventId,
      state: "review_required",
      verifiedAt: refund.verifiedAt
    });
    expect(tx.getInvoice).not.toHaveBeenCalled();
    expect(tx.markInvoicePaid).not.toHaveBeenCalled();
    expect(tx.getSubscription).not.toHaveBeenCalled();
    expect(tx.compareAndSwapSubscriptionWithAudit).not.toHaveBeenCalled();
  });

  it("rejects an unauthenticated refund without treating it as verified financial evidence", async () => {
    const { tx, unitOfWork } = fixture();
    const refund = { ...event, eventType: "payment_refunded" as const, authenticity: "unverified" as const };
    const result = await processSubscriptionPayment(unitOfWork, { ...input, event: refund });

    expect(result).toEqual({ status: "rejected", reason: "event_not_authenticated" });
    expect(tx.setPaymentEventState).toHaveBeenCalledWith({
      tenantId: "tenant-a",
      paymentEventId: input.paymentEventId,
      state: "rejected",
      verifiedAt: null
    });
    expect(tx.markInvoicePaid).not.toHaveBeenCalled();
    expect(tx.compareAndSwapSubscriptionWithAudit).not.toHaveBeenCalled();
  });

  it("records a mismatched payment as rejected without paying the invoice", async () => {
    const { tx, unitOfWork } = fixture();
    const result = await processSubscriptionPayment(unitOfWork, {
      ...input,
      event: { ...event, amountMinorUnits: "1" }
    });

    expect(result).toEqual({ status: "rejected", reason: "amount_mismatch" });
    expect(tx.setPaymentEventState).toHaveBeenCalledWith({
      tenantId: "tenant-a",
      paymentEventId: "11111111-1111-4111-8111-111111111111",
      state: "rejected",
      verifiedAt: null
    });
    expect(tx.markInvoicePaid).not.toHaveBeenCalled();
    expect(tx.compareAndSwapSubscriptionWithAudit).not.toHaveBeenCalled();
  });

  it("keeps verified payment evidence when the subscription cannot be activated", async () => {
    const { tx, unitOfWork } = fixture({
      getSubscription: vi.fn(async () => ({
        ...subscription,
        status: "suspended" as const
      }))
    });
    const result = await processSubscriptionPayment(unitOfWork, input);

    expect(result).toEqual({
      status: "payment_verified_activation_blocked",
      reason: "subscription_not_eligible"
    });
    expect(tx.markInvoicePaid).toHaveBeenCalledOnce();
    expect(tx.setPaymentEventState).toHaveBeenCalledWith({
      tenantId: "tenant-a",
      paymentEventId: "11111111-1111-4111-8111-111111111111",
      state: "verified",
      verifiedAt: event.verifiedAt
    });
    expect(tx.compareAndSwapSubscriptionWithAudit).not.toHaveBeenCalled();
  });

  it("requests transaction retry when invoice state changed concurrently", async () => {
    const { unitOfWork } = fixture({
      markInvoicePaid: vi.fn(async () => false)
    });
    await expect(processSubscriptionPayment(unitOfWork, input))
      .rejects.toBeInstanceOf(RetryableSubscriptionPaymentError);
  });

  it("requests transaction retry when subscription compare-and-swap loses", async () => {
    const { unitOfWork } = fixture({
      compareAndSwapSubscriptionWithAudit: vi.fn(async () => false)
    });
    await expect(processSubscriptionPayment(unitOfWork, input))
      .rejects.toBeInstanceOf(RetryableSubscriptionPaymentError);
  });

  it("does not process a payment for another authenticated tenant", async () => {
    const { tx, unitOfWork } = fixture();
    const result = await processSubscriptionPayment(unitOfWork, {
      ...input,
      event: { ...event, tenantId: "tenant-b" }
    });
    expect(result).toEqual({ status: "rejected", reason: "tenant_mismatch" });
    expect(unitOfWork.transaction).not.toHaveBeenCalled();
    expect(tx.claimProviderEvent).not.toHaveBeenCalled();
  });
});
