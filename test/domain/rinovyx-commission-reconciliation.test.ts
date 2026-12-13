import { describe, expect, it } from "vitest";
import {
  reconcileCommissionPaymentAgainstBankFeed,
  type CommissionPaymentSubmissionForReconciliation,
  type TrustedCommissionBankTransaction
} from "../../src/domain/rinovyx-commission-reconciliation.js";

const submission: CommissionPaymentSubmissionForReconciliation = {
  tenantId: "tenant-a",
  statementId: "00000000-0000-4000-8000-000000000001",
  amountMinorUnits: "125000",
  currencyCode: "IRR",
  paymentReference: "SELLER-SETTLEMENT-0001",
  state: "submitted"
};
const transaction: TrustedCommissionBankTransaction = {
  transactionId: "bank-tx-0001",
  accountRef: "rinovyx-platform-revenue-account",
  reference: "SELLER-SETTLEMENT-0001",
  amountMinorUnits: "125000",
  currencyCode: "IRR",
  authenticity: "verified"
};

describe("RINOVYX commission revenue reconciliation", () => {
  it("matches only an exact reference, account, amount and IRR currency from verified bank evidence", () => {
    expect(reconcileCommissionPaymentAgainstBankFeed(
      submission, [transaction], "rinovyx-platform-revenue-account"
    )).toEqual({
      status: "matched",
      statementId: submission.statementId,
      tenantId: submission.tenantId,
      transactionId: transaction.transactionId,
      amountMinorUnits: "125000",
      currencyCode: "IRR"
    });
  });

  it("never matches by amount alone when the payment reference is absent", () => {
    expect(reconcileCommissionPaymentAgainstBankFeed(
      { ...submission, paymentReference: null }, [transaction], "rinovyx-platform-revenue-account"
    )).toMatchObject({ status: "unmatched", reason: "payment_reference_missing" });
  });

  it("quarantines duplicate exact references as ambiguous", () => {
    expect(reconcileCommissionPaymentAgainstBankFeed(
      submission, [transaction, { ...transaction, transactionId: "bank-tx-0002" }],
      "rinovyx-platform-revenue-account"
    )).toMatchObject({ status: "ambiguous", reason: "multiple_exact_reference_matches" });
  });

  it("rejects a transaction credited to another account", () => {
    expect(reconcileCommissionPaymentAgainstBankFeed(
      submission, [{ ...transaction, accountRef: "unrelated-account" }],
      "rinovyx-platform-revenue-account"
    )).toMatchObject({ status: "mismatch", reason: "wrong_platform_account" });
  });

  it("does not treat unverified bank-feed data as a received commission", () => {
    expect(reconcileCommissionPaymentAgainstBankFeed(
      submission, [{ ...transaction, authenticity: "unverified" }],
      "rinovyx-platform-revenue-account"
    )).toMatchObject({ status: "unverified", reason: "bank_evidence_unverified" });
  });

  it("rejects amount and currency mismatches", () => {
    expect(reconcileCommissionPaymentAgainstBankFeed(
      submission, [{ ...transaction, amountMinorUnits: "124999" }],
      "rinovyx-platform-revenue-account"
    )).toMatchObject({ status: "mismatch", reason: "bank_amount_mismatch" });
    expect(reconcileCommissionPaymentAgainstBankFeed(
      submission, [{ ...transaction, currencyCode: "USD" }],
      "rinovyx-platform-revenue-account"
    )).toMatchObject({ status: "mismatch", reason: "bank_currency_mismatch" });
  });

  it("never allocates the same bank transaction to two commission submissions", () => {
    expect(reconcileCommissionPaymentAgainstBankFeed(
      submission, [transaction], "rinovyx-platform-revenue-account", ["bank-tx-0001"]
    )).toMatchObject({
      status: "already_processed",
      reason: "bank_transaction_already_allocated"
    });
  });

  it("does not replay a submission that is already verified or rejected", () => {
    expect(reconcileCommissionPaymentAgainstBankFeed(
      { ...submission, state: "verified" }, [transaction], "rinovyx-platform-revenue-account"
    )).toMatchObject({ status: "already_processed", reason: "submission_not_pending" });
  });
});
