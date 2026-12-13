import { describe, expect, it } from "vitest";
import { bankTransactionIdempotencyKey, createBankAccountFingerprint, decodeBankAccountFingerprintKey, reconcileVerifiedBankTransaction, type OpenPaymentCandidate, type VerifiedBankTransaction } from "../../src/finance/bank-reconciliation.js";

const transaction: VerifiedBankTransaction = { provider: "bank-melli", destinationAccountFingerprint: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", externalTransactionId: "trace-20261213-001", paymentReference: "seller-payment-001", amountMinorUnits: "1250000", currencyCode: "IRR", occurredAt: "2026-12-13T08:30:00.000Z", payloadDigest: "a".repeat(64) };
const candidate: OpenPaymentCandidate = { paymentSubmissionId: "payment-001", paymentReference: "seller-payment-001", amountMinorUnits: "1250000", currencyCode: "IRR", paymentState: "submitted", statementState: "closed", amountDueMinorUnits: "1500000", disputedAmountMinorUnits: "0", alreadyVerifiedMinorUnits: "250000" };

describe("deterministic bank transaction reconciliation", () => {
  it("accepts only canonical 32-byte base64 fingerprint keys", () => {
    const encoded = Buffer.alloc(32, 7).toString("base64");
    expect(decodeBankAccountFingerprintKey(encoded)).toEqual(Buffer.alloc(32, 7));
    expect(() => decodeBankAccountFingerprintKey("not-base64")).toThrow();
    expect(() => decodeBankAccountFingerprintKey(Buffer.alloc(16).toString("base64"))).toThrow();
  });

  it("fingerprints a normalized Iranian IBAN with a keyed SHA-256 digest", () => {
    const key = Buffer.alloc(32, 7);
    const plain = createBankAccountFingerprint(`IR49${"0".repeat(22)}`, key);
    const spaced = createBankAccountFingerprint(`IR 49${"0".repeat(22)}`, key);
    expect(plain).toMatch(/^[a-f0-9]{64}$/u);
    expect(spaced).toBe(plain);
    expect(createBankAccountFingerprint(`IR49${"0".repeat(22)}`, Buffer.alloc(32, 8))).not.toBe(plain);
  });

  it("rejects malformed Iranian IBANs and weak fingerprint keys", () => {
    expect(() => createBankAccountFingerprint("not-an-iban", Buffer.alloc(32))).toThrow();
    expect(() => createBankAccountFingerprint(`IR49${"0".repeat(22)}`, Buffer.alloc(16))).toThrow();
  });

  it("matches exact reference, destination, currency and remaining amount", () => {
    expect(reconcileVerifiedBankTransaction(transaction, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", [candidate])).toEqual({ kind: "match", paymentSubmissionId: "payment-001", idempotencyKey: bankTransactionIdempotencyKey(transaction) });
  });
  it("rejects an unknown destination account", () => expect(reconcileVerifiedBankTransaction(transaction, "c".repeat(64), [candidate])).toEqual({ kind: "unmatched", reason: "account_mismatch" }));
  it("treats a previously recorded transaction as duplicate", () => { const key = bankTransactionIdempotencyKey(transaction); expect(reconcileVerifiedBankTransaction(transaction, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", [candidate], new Set([key]))).toEqual({ kind: "duplicate", idempotencyKey: key }); });
  it("fails closed when a reference identifies multiple submissions", () => expect(reconcileVerifiedBankTransaction(transaction, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", [candidate, { ...candidate, paymentSubmissionId: "payment-002" }])).toEqual({ kind: "unmatched", reason: "ambiguous_reference" }));
  it("rejects inexact amounts", () => expect(reconcileVerifiedBankTransaction({ ...transaction, amountMinorUnits: "1249999" }, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", [candidate])).toEqual({ kind: "unmatched", reason: "amount_mismatch" }));
  it("does not reconcile before statement closure", () => expect(reconcileVerifiedBankTransaction(transaction, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", [{ ...candidate, statementState: "open" }])).toEqual({ kind: "unmatched", reason: "payment_not_eligible" }));
  it("rejects malformed evidence and non-canonical amounts", () => { expect(reconcileVerifiedBankTransaction({ ...transaction, amountMinorUnits: "01" }, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", [candidate])).toEqual({ kind: "unmatched", reason: "invalid_evidence" }); expect(reconcileVerifiedBankTransaction({ ...transaction, payloadDigest: "bad" }, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", [candidate])).toEqual({ kind: "unmatched", reason: "invalid_evidence" }); });
  it("does not match rejected submissions", () => expect(reconcileVerifiedBankTransaction(transaction, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", [{ ...candidate, paymentState: "rejected" }])).toEqual({ kind: "unmatched", reason: "payment_not_eligible" }));
});
