import { describe, expect, it } from "vitest";
import { matchRinovyxDepositTransfer } from "../../src/core/rinovyx-deposit-transfer.js";

describe("matchRinovyxDepositTransfer", () => {
  const declaration = {
    orderId: "order-123",
    amountMinorUnits: "800000",
    currencyCode: "IRR",
    destinationAccountId: "rinovyx-bank-account-1",
    transferReference: "RVX-ORDER-123"
  };
  const bank = {
    bankTransactionId: "bank-tx-987",
    amountMinorUnits: "800000",
    currencyCode: "IRR",
    destinationAccountId: "rinovyx-bank-account-1",
    transferReference: "RVX-ORDER-123",
    settledAt: "2026-12-20T10:15:00.000Z",
    status: "settled"
  };

  it("matches only exact bank-observed amount, destination and reference", () => {
    expect(matchRinovyxDepositTransfer(declaration, bank)).toEqual({
      matched: true,
      bankTransactionId: "bank-tx-987",
      settledAt: "2026-12-20T10:15:00.000Z"
    });
  });

  it("normalizes spaces, hyphens and letter case in references", () => {
    expect(matchRinovyxDepositTransfer(
      { ...declaration, transferReference: "rvx order 123" },
      { ...bank, transferReference: "RVX-ORDER-123" }
    ).matched).toBe(true);
  });

  it("rejects amount, destination and reference mismatches independently", () => {
    expect(matchRinovyxDepositTransfer(declaration, { ...bank, amountMinorUnits: "800001" }))
      .toEqual({ matched: false, reason: "amount_mismatch" });
    expect(matchRinovyxDepositTransfer(declaration, { ...bank, currencyCode: "USD" }))
      .toEqual({ matched: false, reason: "invalid_bank_observation" });
    expect(matchRinovyxDepositTransfer(declaration, { ...bank, status: "pending" }))
      .toEqual({ matched: false, reason: "bank_transaction_not_settled" });
    expect(matchRinovyxDepositTransfer(declaration, { ...bank, status: "reversed" }))
      .toEqual({ matched: false, reason: "bank_transaction_not_settled" });
    expect(matchRinovyxDepositTransfer(declaration, { ...bank, destinationAccountId: "other" }))
      .toEqual({ matched: false, reason: "destination_mismatch" });
    expect(matchRinovyxDepositTransfer(declaration, { ...bank, transferReference: "OTHER" }))
      .toEqual({ matched: false, reason: "reference_mismatch" });
  });

  it("rejects a bank transaction already applied to another order", () => {
    expect(matchRinovyxDepositTransfer(declaration, bank, new Set(["bank-tx-987"])))
      .toEqual({ matched: false, reason: "bank_transaction_already_consumed" });
  });

  it("rejects malformed or buyer-only evidence", () => {
    expect(matchRinovyxDepositTransfer({ ...declaration, amountMinorUnits: "0" }, bank))
      .toEqual({ matched: false, reason: "invalid_declaration" });
    expect(matchRinovyxDepositTransfer(declaration, { ...bank, settledAt: "not-a-date" }))
      .toEqual({ matched: false, reason: "invalid_bank_observation" });
  });
});
