import { describe, expect, it } from "vitest";
import {
  reconcileSubscriptionPayment,
  type IssuedSubscriptionInvoiceSnapshot,
  type TrustedSubscriptionPaymentEvent
} from "../../src/subscriptions/subscription-payment-reconciliation.js";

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

const invoice: IssuedSubscriptionInvoiceSnapshot = {
  tenantId: "tenant-a",
  invoiceId: "invoice-001",
  subscriptionId: "subscription-001",
  status: "issued",
  totalMinorUnits: "125000",
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0,
  periodStart: "2026-12-10T09:00:00.000Z",
  periodEnd: "2027-01-10T09:00:00.000Z"
};

describe("subscription payment reconciliation", () => {
  it("creates activation evidence only for an exact authenticated invoice payment", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event,
      invoice
    })).toEqual({
      kind: "verified_payment",
      evidence: {
        verificationSource: "trusted_billing_boundary",
        paymentReference: "provider-x:merchant-a:event-001",
        verifiedAt: event.verifiedAt,
        paidThrough: invoice.periodEnd
      }
    });
  });

  it("rejects cross-tenant events", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event: { ...event, tenantId: "tenant-b" },
      invoice
    })).toEqual({ kind: "rejected", reason: "tenant_mismatch" });
  });

  it("rejects cross-tenant invoices", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event,
      invoice: { ...invoice, tenantId: "tenant-b" }
    })).toEqual({ kind: "rejected", reason: "tenant_mismatch" });
  });

  it("rejects a provider event that names a different invoice", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event: { ...event, invoiceId: "invoice-other" },
      invoice
    })).toEqual({ kind: "rejected", reason: "invalid_invoice" });
  });

  it("rejects provider events that have not passed trusted authentication", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event: { ...event, authenticity: "unverified" },
      invoice
    })).toEqual({ kind: "rejected", reason: "event_not_authenticated" });
  });

  it("rejects failed, reversed, and refunded events without activation evidence", () => {
    for (const eventType of ["payment_failed", "payment_reversed", "payment_refunded"] as const) {
      expect(reconcileSubscriptionPayment({
        authenticatedTenantId: "tenant-a",
        event: { ...event, eventType },
        invoice
      })).toEqual({ kind: "rejected", reason: "event_not_successful" });
    }
  });

  it("rejects an amount mismatch", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event: { ...event, amountMinorUnits: "124999" },
      invoice
    })).toEqual({ kind: "rejected", reason: "amount_mismatch" });
  });

  it("rejects a currency or exponent mismatch", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event: { ...event, currencyCode: "USD" },
      invoice
    })).toEqual({ kind: "rejected", reason: "currency_mismatch" });

    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event: { ...event, currencyMinorUnitExponent: 2 },
      invoice
    })).toEqual({ kind: "rejected", reason: "currency_mismatch" });
  });

  it("does not re-activate an already-paid invoice", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event,
      invoice: { ...invoice, status: "paid" }
    })).toEqual({ kind: "already_paid" });
  });

  it("does not classify a mismatched amount as an already-paid duplicate", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event: { ...event, amountMinorUnits: "1" },
      invoice: { ...invoice, status: "paid" }
    })).toEqual({ kind: "rejected", reason: "amount_mismatch" });
  });

  it("rejects void and uncollectible invoices", () => {
    for (const status of ["void", "uncollectible", "refunded"] as const) {
      expect(reconcileSubscriptionPayment({
        authenticatedTenantId: "tenant-a",
        event,
        invoice: { ...invoice, status }
      })).toEqual({ kind: "rejected", reason: "invoice_not_payable" });
    }
  });

  it("rejects malformed monetary values and timestamps", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event: { ...event, amountMinorUnits: "01" },
      invoice
    })).toEqual({ kind: "rejected", reason: "invalid_event" });

    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event: { ...event, verifiedAt: "invalid" },
      invoice
    })).toEqual({ kind: "rejected", reason: "invalid_timestamp" });
  });

  it("rejects verification timestamps preceding provider event time", () => {
    expect(reconcileSubscriptionPayment({
      authenticatedTenantId: "tenant-a",
      event: {
        ...event,
        providerOccurredAt: "2026-12-10T09:00:03.000Z",
        verifiedAt: "2026-12-10T09:00:02.000Z"
      },
      invoice
    })).toEqual({ kind: "rejected", reason: "invalid_timestamp" });
  });
});
