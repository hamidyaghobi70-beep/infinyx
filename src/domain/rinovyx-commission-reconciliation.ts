/**
 * Deterministic commission-revenue bank-feed reconciliation.
 *
 * This pure matcher is not a bank connector or trust boundary. Inputs must
 * come from an authenticated bank statement/feed adapter that has verified
 * the provider identity, merchant account, statement integrity and event
 * authenticity. Seller-entered references and browser callbacks are not
 * authoritative bank evidence.
 *
 * V1 accepts only integer IRR amounts. It never matches by amount/date alone.
 */
export interface CommissionPaymentSubmissionForReconciliation {
  readonly tenantId: string;
  readonly statementId: string;
  readonly amountMinorUnits: string;
  readonly currencyCode: string;
  readonly paymentReference: string | null;
  readonly state: "submitted" | "verified" | "rejected";
}

export interface TrustedCommissionBankTransaction {
  readonly transactionId: string;
  readonly accountRef: string;
  readonly reference: string | null;
  readonly amountMinorUnits: string;
  readonly currencyCode: string;
  readonly authenticity: "verified" | "unverified";
}

export type CommissionReconciliationResult =
  | {
      readonly status: "matched";
      readonly statementId: string;
      readonly tenantId: string;
      readonly transactionId: string;
      readonly amountMinorUnits: string;
      readonly currencyCode: "IRR";
    }
  | {
      readonly status: "unmatched" | "ambiguous" | "mismatch" | "unverified" | "already_processed";
      readonly reason:
        | "payment_reference_missing"
        | "no_exact_reference_match"
        | "multiple_exact_reference_matches"
        | "wrong_platform_account"
        | "bank_amount_mismatch"
        | "bank_currency_mismatch"
        | "bank_evidence_unverified"
        | "submission_not_pending"
        | "bank_transaction_already_allocated";
      readonly statementId: string;
      readonly tenantId: string;
    };

const POSITIVE_INTEGER = /^[1-9][0-9]{0,18}$/u;
const MAX_BIGINT = 9_223_372_036_854_775_807n;

export function reconcileCommissionPaymentAgainstBankFeed(
  submission: CommissionPaymentSubmissionForReconciliation,
  bankTransactions: readonly TrustedCommissionBankTransaction[],
  expectedPlatformAccountRef: string,
  consumedTransactionIds: readonly string[] = []
): CommissionReconciliationResult {
  const base = { statementId: submission.statementId, tenantId: submission.tenantId };
  if (submission.state !== "submitted") {
    return { status: "already_processed", reason: "submission_not_pending", ...base };
  }
  if (!submission.paymentReference || submission.paymentReference.trim() !== submission.paymentReference) {
    return { status: "unmatched", reason: "payment_reference_missing", ...base };
  }
  if (submission.currencyCode !== "IRR" || !POSITIVE_INTEGER.test(submission.amountMinorUnits) ||
      BigInt(submission.amountMinorUnits) > MAX_BIGINT) {
    return { status: "mismatch", reason: "bank_currency_mismatch", ...base };
  }

  const candidates = bankTransactions.filter(transaction =>
    transaction.reference === submission.paymentReference
  );
  if (candidates.length === 0) {
    return { status: "unmatched", reason: "no_exact_reference_match", ...base };
  }
  if (candidates.length > 1) {
    return { status: "ambiguous", reason: "multiple_exact_reference_matches", ...base };
  }

  const transaction = candidates[0]!;
  if (consumedTransactionIds.includes(transaction.transactionId)) {
    return { status: "already_processed", reason: "bank_transaction_already_allocated", ...base };
  }
  if (!expectedPlatformAccountRef || transaction.accountRef !== expectedPlatformAccountRef) {
    return { status: "mismatch", reason: "wrong_platform_account", ...base };
  }
  if (transaction.authenticity !== "verified") {
    return { status: "unverified", reason: "bank_evidence_unverified", ...base };
  }
  if (transaction.currencyCode !== "IRR") {
    return { status: "mismatch", reason: "bank_currency_mismatch", ...base };
  }
  if (!POSITIVE_INTEGER.test(transaction.amountMinorUnits) ||
      BigInt(transaction.amountMinorUnits) > MAX_BIGINT ||
      BigInt(transaction.amountMinorUnits) !== BigInt(submission.amountMinorUnits)) {
    return { status: "mismatch", reason: "bank_amount_mismatch", ...base };
  }

  return {
    status: "matched",
    statementId: submission.statementId,
    tenantId: submission.tenantId,
    transactionId: transaction.transactionId,
    amountMinorUnits: transaction.amountMinorUnits,
    currencyCode: "IRR"
  };
}
