import { createHmac } from "node:crypto";

export function decodeBankAccountFingerprintKey(encoded: string): Buffer {
  if (typeof encoded !== "string" || !/^[A-Za-z0-9+/]{43}=$/u.test(encoded)) {
    throw new TypeError("Bank account fingerprint key must be canonical base64.");
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new TypeError("Bank account fingerprint key must decode to exactly 32 bytes.");
  }
  return key;
}

export function createBankAccountFingerprint(sheba: string, key: Buffer): string {
  const normalized = typeof sheba === "string" ? sheba.replace(/\s+/gu, "").toUpperCase() : "";
  const rearranged = normalized.slice(4) + normalized.slice(0, 4);
  const numericIban = rearranged.replace(/[A-Z]/gu, character =>
    String(character.charCodeAt(0) - 55)
  );
  if (!/^IR[0-9]{24}$/u.test(normalized) ||
      !/^\d+$/u.test(numericIban) || BigInt(numericIban) % 97n !== 1n ||
      !Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError("A valid checksum-verified Iranian IBAN and 32-byte fingerprint key are required.");
  }
  return createHmac("sha256", key).update(`rinovyx-bank-account:v1:${normalized}`, "utf8").digest("hex");
}

export interface VerifiedBankTransaction {
  readonly provider: string;
  readonly destinationAccountFingerprint: string;
  readonly externalTransactionId: string;
  readonly paymentReference: string;
  readonly amountMinorUnits: string;
  readonly currencyCode: string;
  readonly occurredAt: string;
  readonly postedAt?: string;
  readonly payloadDigest: string;
}

export interface OpenPaymentCandidate {
  readonly paymentSubmissionId: string;
  readonly paymentReference: string | null;
  readonly amountMinorUnits: string;
  readonly currencyCode: string;
  readonly paymentState: "submitted" | "verified" | "rejected";
  readonly statementState: "open" | "closed" | "settled" | "overdue" | "disputed";
  readonly amountDueMinorUnits: string;
  readonly disputedAmountMinorUnits: string;
  readonly alreadyVerifiedMinorUnits: string;
}

export type BankReconciliationDecision =
  | { readonly kind: "match"; readonly paymentSubmissionId: string; readonly idempotencyKey: string }
  | { readonly kind: "duplicate"; readonly idempotencyKey: string }
  | { readonly kind: "unmatched"; readonly reason: "account_mismatch" | "no_reference_match" | "amount_mismatch" | "currency_mismatch" | "payment_not_eligible" | "ambiguous_reference" | "invalid_evidence" };

const SHA256 = /^[a-f0-9]{64}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
const INTEGER = /^(0|[1-9][0-9]{0,17})$/u;

function validText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim() &&
    value.length <= max && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function minorUnits(value: unknown): bigint | null {
  if (typeof value !== "string" || !INTEGER.test(value)) return null;
  try { return BigInt(value); } catch { return null; }
}

export function bankTransactionIdempotencyKey(transaction: Pick<VerifiedBankTransaction,
  "provider" | "destinationAccountFingerprint" | "externalTransactionId">): string {
  if (!validText(transaction.provider, 64) || !validText(transaction.destinationAccountFingerprint, 128) ||
      !validText(transaction.externalTransactionId, 160)) throw new TypeError("Invalid bank transaction identity.");
  return `bank:v1:${Buffer.from(JSON.stringify([
    transaction.provider, transaction.destinationAccountFingerprint, transaction.externalTransactionId
  ])).toString("base64url")}`;
}

/** Pure deterministic matching. This does not authenticate a bank response or write financial state. */
export function reconcileVerifiedBankTransaction(
  transaction: VerifiedBankTransaction,
  expectedDestinationFingerprint: string,
  candidates: readonly OpenPaymentCandidate[],
  previouslyRecordedIdempotencyKeys: ReadonlySet<string> = new Set()
): BankReconciliationDecision {
  const idempotencyKey = (() => { try { return bankTransactionIdempotencyKey(transaction); } catch { return null; } })();
  const amount = minorUnits(transaction.amountMinorUnits);
  const occurredAt = new Date(transaction.occurredAt);
  if (!idempotencyKey || !validText(transaction.paymentReference, 160) || amount === null || amount <= 0 ||
      !SHA256.test(transaction.destinationAccountFingerprint) ||
      !CURRENCY.test(transaction.currencyCode) || !SHA256.test(transaction.payloadDigest) ||
      !validText(transaction.occurredAt, 64) || !Number.isFinite(occurredAt.getTime())) {
    return { kind: "unmatched", reason: "invalid_evidence" };
  }
  if (previouslyRecordedIdempotencyKeys.has(idempotencyKey)) return { kind: "duplicate", idempotencyKey };
  if (transaction.destinationAccountFingerprint !== expectedDestinationFingerprint) return { kind: "unmatched", reason: "account_mismatch" };
  const references = candidates.filter(candidate => candidate.paymentReference === transaction.paymentReference);
  if (references.length === 0) return { kind: "unmatched", reason: "no_reference_match" };
  if (references.length > 1) return { kind: "unmatched", reason: "ambiguous_reference" };
  const candidate = references[0]!;
  if (candidate.paymentState !== "submitted" || candidate.statementState !== "closed") return { kind: "unmatched", reason: "payment_not_eligible" };
  if (candidate.currencyCode !== transaction.currencyCode) return { kind: "unmatched", reason: "currency_mismatch" };
  const candidateAmount = minorUnits(candidate.amountMinorUnits);
  const due = minorUnits(candidate.amountDueMinorUnits);
  const disputed = minorUnits(candidate.disputedAmountMinorUnits);
  const alreadyVerified = minorUnits(candidate.alreadyVerifiedMinorUnits);
  if (candidateAmount === null || due === null || disputed === null || alreadyVerified === null ||
      disputed > due || alreadyVerified > due - disputed) return { kind: "unmatched", reason: "invalid_evidence" };
  const remaining = due - disputed - alreadyVerified;
  if (amount !== candidateAmount || amount !== remaining) return { kind: "unmatched", reason: "amount_mismatch" };
  if (!validText(candidate.paymentSubmissionId, 64)) return { kind: "unmatched", reason: "invalid_evidence" };
  return { kind: "match", paymentSubmissionId: candidate.paymentSubmissionId, idempotencyKey };
}
