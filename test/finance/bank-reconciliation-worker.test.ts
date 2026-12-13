import { describe, expect, it, vi } from "vitest";
import { reconcileAuthenticatedBankFeedPage } from "../../src/finance/bank-reconciliation-worker.js";
import type { VerifiedBankTransaction } from "../../src/finance/bank-reconciliation.js";

const transaction: VerifiedBankTransaction & { readonly postedAt: string } = {
  provider: "bank-melli",
  destinationAccountFingerprint: "acct-fingerprint-v1",
  externalTransactionId: "trace-001",
  paymentReference: "payment-001",
  amountMinorUnits: "1000",
  currencyCode: "IRR",
  occurredAt: "2026-12-13T08:30:00.000Z",
  postedAt: "2026-12-13T08:31:00.000Z",
  payloadDigest: "a".repeat(64)
};

describe("bank reconciliation worker boundary", () => {
  it("uses the dedicated database function with parameterized, normalized bank evidence", async () => {
    const query = vi.fn(async () => ({ rows: [{ result: { kind: "matched", bankTransactionId: "bank-tx-1", paymentSubmissionId: "payment-1" } }] }));
    const result = await reconcileAuthenticatedBankFeedPage({ query } as never, {
      providerCode: "bank-melli", transactions: [transaction], nextCursor: null
    });
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_reconcile_bank_transaction");
    expect(query.mock.calls[0]?.[1]).toEqual([
      "bank-melli", "acct-fingerprint-v1", "trace-001", "payment-001", "1000", "IRR",
      "2026-12-13T08:30:00.000Z", "2026-12-13T08:31:00.000Z", "a".repeat(64)
    ]);
    expect(result[0]?.outcome).toBe("matched");
  });

  it("rejects a provider mismatch before calling the database", async () => {
    const query = vi.fn();
    await expect(reconcileAuthenticatedBankFeedPage({ query } as never, {
      providerCode: "bank-melli", transactions: [{ ...transaction, provider: "other-bank" }], nextCursor: null
    })).rejects.toThrow("non-canonical");
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects malformed amounts before calling the database", async () => {
    const query = vi.fn();
    await expect(reconcileAuthenticatedBankFeedPage({ query } as never, {
      providerCode: "bank-melli", transactions: [{ ...transaction, amountMinorUnits: "01" }], nextCursor: null
    })).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
});
