/**
 * Trusted verification boundary for RINOVYX subscription payment attempts.
 *
 * This module verifies only an authority that must already be bound to a
 * persisted tenant-scoped payment attempt and issued invoice. It does not
 * create invoices, persist results, accept browser-supplied amounts, or
 * activate subscriptions. The caller must persist the returned evidence and
 * pass it through the existing subscription reconciliation transaction.
 */
import type { ZarinpalVerification } from "./zarinpal-client.js";

export interface ZarinpalPaymentVerifier {
  verifyPayment(input: {
    readonly authority: string;
    readonly amountRial: string;
  }): Promise<ZarinpalVerification>;
}

export interface VerifiedZarinpalSubscriptionPayment {
  readonly verificationSource: "zarinpal_server_verification";
  readonly tenantId: string;
  readonly invoiceId: string;
  readonly providerNamespace: "zarinpal";
  readonly providerAccountRef: string;
  readonly authority: string;
  readonly providerReferenceId: string;
  /** Exact whole Rials verified against the persisted invoice snapshot. */
  readonly amountRial: string;
  readonly currencyCode: "IRR";
  readonly currencyMinorUnitExponent: 0;
  readonly verifiedAt: string;
}

export type ZarinpalSubscriptionVerificationResult =
  | { readonly status: "verified"; readonly evidence: VerifiedZarinpalSubscriptionPayment }
  | { readonly status: "already_verified_reconciliation_required"; readonly authority: string; readonly referenceId: string | null }
  | { readonly status: "rejected"; readonly reason: "invalid_attempt" | "callback_authority_mismatch" | "provider_rejected" };

function validIdentifier(value: string): boolean {
  return typeof value === "string" && value.trim().length > 0 &&
    value.length <= 256 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}
function validAuthority(value: string): boolean {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,64}$/u.test(value);
}
function validRialAmount(value: string): boolean {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,14}$/u.test(value)) return false;
  try { return BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER); } catch { return false; }
}

/**
 * The tenant, invoice, authority, and amount must come from a persisted
 * server-side attempt/invoice lookup. Only callbackAuthority is untrusted
 * callback input; it is compared and never used to select the amount.
 */
export async function verifyZarinpalSubscriptionAttempt(input: {
  readonly verifier: ZarinpalPaymentVerifier;
  readonly tenantId: string;
  readonly invoiceId: string;
  readonly providerAccountRef: string;
  readonly expectedAuthority: string;
  readonly callbackAuthority: string;
  readonly expectedAmountRial: string;
  readonly verifiedAt: string;
}): Promise<ZarinpalSubscriptionVerificationResult> {
  if (!validIdentifier(input.tenantId) ||
      !validIdentifier(input.invoiceId) ||
      !validIdentifier(input.providerAccountRef) ||
      !validAuthority(input.expectedAuthority) ||
      !validAuthority(input.callbackAuthority) ||
      !validRialAmount(input.expectedAmountRial) ||
      !Number.isFinite(Date.parse(input.verifiedAt))) {
    return { status: "rejected", reason: "invalid_attempt" };
  }
  if (input.callbackAuthority !== input.expectedAuthority) {
    return { status: "rejected", reason: "callback_authority_mismatch" };
  }

  const result = await input.verifier.verifyPayment({
    authority: input.expectedAuthority,
    amountRial: input.expectedAmountRial
  });

  if (result.authority !== input.expectedAuthority) {
    return { status: "rejected", reason: "provider_rejected" };
  }
  if (result.status === "rejected") {
    return { status: "rejected", reason: "provider_rejected" };
  }
  if (result.status === "already_verified") {
    return {
      status: "already_verified_reconciliation_required",
      authority: result.authority,
      referenceId: result.referenceId
    };
  }

  return {
    status: "verified",
    evidence: Object.freeze({
      verificationSource: "zarinpal_server_verification",
      tenantId: input.tenantId,
      invoiceId: input.invoiceId,
      providerNamespace: "zarinpal",
      providerAccountRef: input.providerAccountRef,
      authority: result.authority,
      providerReferenceId: result.referenceId,
      amountRial: input.expectedAmountRial,
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      verifiedAt: new Date(input.verifiedAt).toISOString()
    })
  };
}
