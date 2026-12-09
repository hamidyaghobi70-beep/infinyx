/**
 * Pure subscription payment-to-invoice reconciliation.
 *
 * This module does not authenticate provider signatures or persist events.
 * Its input must come only from a trusted provider/reconciliation adapter
 * after authenticity and merchant-account checks have succeeded.
 * A caller-supplied boolean or client callback is not such an adapter.
 */

export type SubscriptionPaymentEventType =
  | "payment_succeeded"
  | "payment_failed"
  | "payment_reversed"
  | "payment_refunded";

export interface TrustedSubscriptionPaymentEvent {
  readonly tenantId: string;
  readonly providerNamespace: string;
  readonly providerAccountRef: string;
  readonly providerEventId: string;
  readonly invoiceId: string;
  readonly eventType: SubscriptionPaymentEventType;
  readonly authenticity: "verified" | "unverified";
  readonly amountMinorUnits: string;
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
  readonly providerOccurredAt: string;
  readonly verifiedAt: string;
}

export interface IssuedSubscriptionInvoiceSnapshot {
  readonly tenantId: string;
  readonly invoiceId: string;
  readonly subscriptionId: string;
  readonly status: "draft" | "issued" | "paid" | "void" | "uncollectible" | "refunded";
  readonly totalMinorUnits: string;
  readonly currencyCode: string;
  readonly currencyMinorUnitExponent: number;
  readonly periodStart: string;
  readonly periodEnd: string;
}

export interface VerifiedSubscriptionPaymentEvidence {
  readonly verificationSource: "trusted_billing_boundary";
  readonly paymentReference: string;
  readonly verifiedAt: string;
  readonly paidThrough: string;
}

export type SubscriptionPaymentReconciliation =
  | { readonly kind: "verified_payment"; readonly evidence: VerifiedSubscriptionPaymentEvidence }
  | { readonly kind: "rejected"; readonly reason: SubscriptionPaymentRejectionReason }
  | { readonly kind: "already_paid" };

export type SubscriptionPaymentRejectionReason =
  | "invalid_event"
  | "invalid_invoice"
  | "tenant_mismatch"
  | "event_not_authenticated"
  | "event_not_successful"
  | "invoice_not_payable"
  | "amount_mismatch"
  | "currency_mismatch"
  | "invalid_timestamp";

function validIdentifier(value: string): boolean {
  return value.trim().length > 0 && value.length <= 256;
}

function parseMinorUnits(value: string): bigint | null {
  if (!/^(0|[1-9][0-9]*)$/u.test(value)) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

function validCurrency(value: string): boolean {
  return /^[A-Z]{3}$/u.test(value);
}

function validTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

/**
 * Match one authenticated successful provider event to the exact frozen
 * invoice snapshot. Idempotency and uniqueness must still be enforced by
 * the persistence boundary using provider/account/event identity.
 */
export function reconcileSubscriptionPayment(input: {
  readonly authenticatedTenantId: string;
  readonly event: TrustedSubscriptionPaymentEvent;
  readonly invoice: IssuedSubscriptionInvoiceSnapshot | null;
}): SubscriptionPaymentReconciliation {
  const { event, invoice, authenticatedTenantId } = input;

  if (!validIdentifier(authenticatedTenantId) ||
      !validIdentifier(event.tenantId) ||
      !validIdentifier(event.providerNamespace) ||
      !validIdentifier(event.providerAccountRef) ||
      !validIdentifier(event.providerEventId) ||
      !validIdentifier(event.invoiceId)) {
    return { kind: "rejected", reason: "invalid_event" };
  }

  if (event.tenantId !== authenticatedTenantId) {
    return { kind: "rejected", reason: "tenant_mismatch" };
  }

  if (event.authenticity !== "verified") {
    return { kind: "rejected", reason: "event_not_authenticated" };
  }

  if (event.eventType !== "payment_succeeded") {
    return { kind: "rejected", reason: "event_not_successful" };
  }

  if (!invoice ||
      !validIdentifier(invoice.invoiceId) ||
      !validIdentifier(invoice.subscriptionId)) {
    return { kind: "rejected", reason: "invalid_invoice" };
  }

  if (invoice.tenantId !== authenticatedTenantId) {
    return { kind: "rejected", reason: "tenant_mismatch" };
  }

  if (invoice.invoiceId !== event.invoiceId) {
    return { kind: "rejected", reason: "invalid_invoice" };
  }

  if (invoice.status !== "issued" && invoice.status !== "paid") {
    return { kind: "rejected", reason: "invoice_not_payable" };
  }

  const eventAmount = parseMinorUnits(event.amountMinorUnits);
  const invoiceAmount = parseMinorUnits(invoice.totalMinorUnits);
  if (eventAmount === null || invoiceAmount === null ||
      eventAmount < 0n || invoiceAmount < 0n) {
    return { kind: "rejected", reason: "invalid_event" };
  }

  if (eventAmount !== invoiceAmount) {
    return { kind: "rejected", reason: "amount_mismatch" };
  }

  if (!validCurrency(event.currencyCode) ||
      !validCurrency(invoice.currencyCode) ||
      event.currencyMinorUnitExponent !== invoice.currencyMinorUnitExponent ||
      event.currencyCode !== invoice.currencyCode) {
    return { kind: "rejected", reason: "currency_mismatch" };
  }

  if (!Number.isSafeInteger(event.currencyMinorUnitExponent) ||
      event.currencyMinorUnitExponent < 0 ||
      event.currencyMinorUnitExponent > 3) {
    return { kind: "rejected", reason: "currency_mismatch" };
  }

  if (!validTimestamp(event.providerOccurredAt) ||
      !validTimestamp(event.verifiedAt) ||
      !validTimestamp(invoice.periodStart) ||
      !validTimestamp(invoice.periodEnd) ||
      Date.parse(invoice.periodEnd) <= Date.parse(invoice.periodStart) ||
      Date.parse(event.verifiedAt) < Date.parse(event.providerOccurredAt)) {
    return { kind: "rejected", reason: "invalid_timestamp" };
  }

  // Even an already-paid invoice must pass exact amount/currency/event checks;
  // otherwise a forged or mismatched event could be mislabeled as verified.
  if (invoice.status === "paid") {
    return { kind: "already_paid" };
  }

  return {
    kind: "verified_payment",
    evidence: Object.freeze({
      verificationSource: "trusted_billing_boundary",
      paymentReference: [
        event.providerNamespace,
        event.providerAccountRef,
        event.providerEventId
      ].join(":"),
      verifiedAt: event.verifiedAt,
      paidThrough: invoice.periodEnd
    })
  };
}
