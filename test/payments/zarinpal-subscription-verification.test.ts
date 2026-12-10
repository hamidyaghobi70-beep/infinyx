import { describe, expect, it, vi } from "vitest";
import {
  verifyZarinpalSubscriptionAttempt,
  type ZarinpalPaymentVerifier
} from "../../src/payments/zarinpal-subscription-verification.js";

const base = {
  tenantId: "tenant-1",
  invoiceId: "invoice-1",
  providerAccountRef: "merchant-account-ref",
  expectedAuthority: "A000000000000000000000000000000000",
  callbackAuthority: "A000000000000000000000000000000000",
  expectedAmountRial: "4485000",
  verifiedAt: "2026-12-10T10:00:00.000Z"
};

function verifier(result: Awaited<ReturnType<ZarinpalPaymentVerifier["verifyPayment"]>>) {
  return { verifyPayment: vi.fn().mockResolvedValue(result) } satisfies ZarinpalPaymentVerifier;
}

describe("ZarinPal subscription verification boundary", () => {
  it("creates trusted evidence only after server verification of the persisted amount", async () => {
    const client = verifier({
      status: "verified",
      authority: base.expectedAuthority,
      referenceId: "987654321"
    });
    const result = await verifyZarinpalSubscriptionAttempt({ ...base, verifier: client });
    expect(result).toEqual({
      status: "verified",
      evidence: {
        verificationSource: "zarinpal_server_verification",
        tenantId: "tenant-1",
        invoiceId: "invoice-1",
        providerNamespace: "zarinpal",
        providerAccountRef: "merchant-account-ref",
        authority: base.expectedAuthority,
        providerReferenceId: "987654321",
        amountRial: "4485000",
        currencyCode: "IRR",
        currencyMinorUnitExponent: 0,
        verifiedAt: "2026-12-10T10:00:00.000Z"
      }
    });
    expect(client.verifyPayment).toHaveBeenCalledWith({
      authority: base.expectedAuthority,
      amountRial: "4485000"
    });
  });

  it("rejects a callback authority that does not match the persisted attempt", async () => {
    const client = verifier({
      status: "verified",
      authority: base.expectedAuthority,
      referenceId: "987654321"
    });
    const result = await verifyZarinpalSubscriptionAttempt({
      ...base, callbackAuthority: "B000000000000000000000000000000000", verifier: client
    });
    expect(result).toEqual({ status: "rejected", reason: "callback_authority_mismatch" });
    expect(client.verifyPayment).not.toHaveBeenCalled();
  });

  it("does not treat an already-verified response as a fresh activation event", async () => {
    const client = verifier({
      status: "already_verified",
      authority: base.expectedAuthority,
      referenceId: "987654321"
    });
    const result = await verifyZarinpalSubscriptionAttempt({ ...base, verifier: client });
    expect(result).toEqual({
      status: "already_verified_reconciliation_required",
      authority: base.expectedAuthority,
      referenceId: "987654321"
    });
  });

  it("rejects provider failures and invalid persisted amounts", async () => {
    const failed = verifier({
      status: "rejected",
      authority: base.expectedAuthority,
      providerCode: -51
    });
    await expect(verifyZarinpalSubscriptionAttempt({ ...base, verifier: failed }))
      .resolves.toEqual({ status: "rejected", reason: "provider_rejected" });
    const client = verifier({
      status: "verified",
      authority: base.expectedAuthority,
      referenceId: "987654321"
    });
    await expect(verifyZarinpalSubscriptionAttempt({
      ...base, expectedAmountRial: "448500.5", verifier: client
    })).resolves.toEqual({ status: "rejected", reason: "invalid_attempt" });
    expect(client.verifyPayment).not.toHaveBeenCalled();
  });
});
