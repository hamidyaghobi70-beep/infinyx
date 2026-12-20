export interface RinovyxDepositTransferDeclaration {
  readonly orderId: string;
  readonly amountMinorUnits: string;
  readonly currencyCode: string;
  readonly destinationAccountId: string;
  readonly transferReference: string;
}

export interface RinovyxBankTransferObservation {
  /** Stable identifier supplied by the bank statement/API, never by the buyer. */
  readonly bankTransactionId: string;
  readonly amountMinorUnits: string;
  readonly currencyCode: string;
  readonly destinationAccountId: string;
  readonly transferReference: string;
  readonly settledAt: string;
  readonly status: "settled" | "pending" | "reversed";
}

export type RinovyxDepositTransferMatch =
  | { readonly matched: true; readonly bankTransactionId: string; readonly settledAt: string }
  | {
      readonly matched: false;
      readonly reason:
        | "invalid_declaration"
        | "invalid_bank_observation"
        | "amount_mismatch"
        | "currency_mismatch"
        | "bank_transaction_not_settled"
        | "destination_mismatch"
        | "reference_mismatch"
        | "bank_transaction_already_consumed";
    };

function isPositiveMinorUnitAmount(value: string): boolean {
  return /^[1-9][0-9]{0,14}$/u.test(value);
}

function normalizeReference(value: string): string {
  return value.replace(/[\s-]/gu, "").toLocaleUpperCase("en-US");
}

/**
 * Match a buyer declaration against an independently obtained bank observation.
 * A receipt image or buyer-supplied transaction ID is deliberately not accepted
 * as bank evidence. The caller must enforce uniqueness transactionally in storage.
 */
export function matchRinovyxDepositTransfer(
  declaration: RinovyxDepositTransferDeclaration,
  bank: RinovyxBankTransferObservation,
  consumedBankTransactionIds: ReadonlySet<string> = new Set()
): RinovyxDepositTransferMatch {
  if (!declaration.orderId.trim() ||
      !isPositiveMinorUnitAmount(declaration.amountMinorUnits) ||
      declaration.currencyCode !== "IRR" ||
      !declaration.destinationAccountId.trim() ||
      !normalizeReference(declaration.transferReference)) {
    return { matched: false, reason: "invalid_declaration" };
  }

  const settledAt = new Date(bank.settledAt);
  if (!bank.bankTransactionId.trim() ||
      !isPositiveMinorUnitAmount(bank.amountMinorUnits) ||
      bank.currencyCode !== "IRR" ||
      !bank.destinationAccountId.trim() ||
      !normalizeReference(bank.transferReference) ||
      !Number.isFinite(settledAt.getTime()) ||
      !["settled", "pending", "reversed"].includes(bank.status)) {
    return { matched: false, reason: "invalid_bank_observation" };
  }

  if (consumedBankTransactionIds.has(bank.bankTransactionId)) {
    return { matched: false, reason: "bank_transaction_already_consumed" };
  }
  if (bank.status !== "settled") {
    return { matched: false, reason: "bank_transaction_not_settled" };
  }
  if (declaration.currencyCode !== bank.currencyCode) {
    return { matched: false, reason: "currency_mismatch" };
  }
  if (declaration.amountMinorUnits !== bank.amountMinorUnits) {
    return { matched: false, reason: "amount_mismatch" };
  }
  if (declaration.destinationAccountId !== bank.destinationAccountId) {
    return { matched: false, reason: "destination_mismatch" };
  }
  if (normalizeReference(declaration.transferReference) !== normalizeReference(bank.transferReference)) {
    return { matched: false, reason: "reference_mismatch" };
  }

  return {
    matched: true,
    bankTransactionId: bank.bankTransactionId,
    settledAt: settledAt.toISOString()
  };
}
