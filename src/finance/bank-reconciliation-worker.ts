import type { Pool } from "pg";
import type { VerifiedBankTransaction } from "./bank-reconciliation.js";

export interface AuthenticatedBankFeedPage {
  readonly providerCode: string;
  readonly transactions: readonly VerifiedBankTransaction[];
  readonly nextCursor: string | null;
}

export interface BankFeedAdapter {
  /**
   * Must authenticate the bank/provider response and return only final,
   * posted transactions. Provider-specific signature, TLS, OAuth and cursor
   * semantics belong in the adapter, never in the generic reconciliation core.
   */
  fetchPostedTransactions(cursor: string | null): Promise<AuthenticatedBankFeedPage>;
}

export interface BankFeedCursorStore {
  load(providerCode: string): Promise<string | null>;
  save(providerCode: string, cursor: string): Promise<void>;
}

export class PostgresBankFeedCursorStore implements BankFeedCursorStore {
  constructor(
    private readonly servicePool: Pool,
    private readonly accountFingerprint: string
  ) {
    if (!servicePool || typeof servicePool.query !== "function" ||
        typeof accountFingerprint !== "string" || accountFingerprint.length < 32 ||
        accountFingerprint.length > 128) {
      throw new TypeError("Invalid bank feed cursor store configuration.");
    }
  }

  async load(providerCode: string): Promise<string | null> {
    const result = await this.servicePool.query<{ cursor: string | null }>(
      "SELECT public.rinovyx_get_bank_feed_cursor($1, $2) AS cursor",
      [providerCode, this.accountFingerprint]
    );
    return result.rows[0]?.cursor ?? null;
  }

  async save(providerCode: string, cursor: string): Promise<void> {
    await this.servicePool.query(
      "SELECT public.rinovyx_advance_bank_feed_cursor($1, $2, $3)",
      [providerCode, this.accountFingerprint, cursor]
    );
  }
}

export interface BankReconciliationCycleResult {
  readonly providerCode: string;
  readonly processedCount: number;
  readonly reprocessedCount: number;
  readonly matchedCount: number;
  readonly unmatchedCount: number;
  readonly duplicateCount: number;
  readonly nextCursor: string | null;
  readonly results: readonly BankReconciliationResult[];
}

export interface BankReconciliationResult {
  readonly transaction: VerifiedBankTransaction;
  readonly outcome: "matched" | "unmatched" | "duplicate";
  readonly reason?: string;
  readonly bankTransactionId?: string;
  readonly paymentSubmissionId?: string;
}

/**
 * Runs with a dedicated database pool whose login role is a member of
 * infinyx_bank_reconciliation. Never pass the ordinary web/API pool here.
 * Each database function call is atomic and independently idempotent.
 */
export async function reconcileAuthenticatedBankFeedPage(
  servicePool: Pool,
  page: AuthenticatedBankFeedPage
): Promise<readonly BankReconciliationResult[]> {
  if (!servicePool || typeof servicePool.query !== "function" ||
      !page || typeof page.providerCode !== "string" ||
      page.providerCode.length < 2 || page.providerCode.length > 64 ||
      !Array.isArray(page.transactions)) {
    throw new TypeError("Invalid authenticated bank feed page.");
  }

  const results: BankReconciliationResult[] = [];
  for (const transaction of page.transactions) {
    if (transaction.provider !== page.providerCode ||
        transaction.amountMinorUnits !== String(BigInt(transaction.amountMinorUnits)) ||
        !/^[1-9][0-9]{0,17}$/u.test(transaction.amountMinorUnits) ||
        transaction.currencyCode !== transaction.currencyCode.toUpperCase() ||
        !/^[A-Z]{3}$/u.test(transaction.currencyCode) ||
        !Number.isFinite(Date.parse(transaction.occurredAt)) ||
        !Number.isFinite(Date.parse(transaction.postedAt ?? transaction.occurredAt))) {
      throw new TypeError("Bank adapter returned a non-canonical transaction.");
    }
    const postedAt = transaction.postedAt ?? transaction.occurredAt;
    const response = await servicePool.query<{ result: Record<string, unknown> }>(
      "SELECT public.rinovyx_reconcile_bank_transaction($1, $2, $3, $4, $5::bigint, $6, $7::timestamptz, $8::timestamptz, $9, 'posted') AS result",
      [
        transaction.provider,
        transaction.destinationAccountFingerprint,
        transaction.externalTransactionId,
        transaction.paymentReference,
        transaction.amountMinorUnits,
        transaction.currencyCode,
        transaction.occurredAt,
        postedAt,
        transaction.payloadDigest
      ]
    );
    const value = response.rows[0]?.result;
    if (!value || typeof value !== "object" ||
        !["matched", "unmatched", "duplicate"].includes(String(value.kind))) {
      throw new Error("Bank reconciliation database returned an invalid result.");
    }
    results.push({
      transaction,
      outcome: value.kind as BankReconciliationResult["outcome"],
      ...(typeof value.reason === "string" ? { reason: value.reason } : {}),
      ...(typeof value.bankTransactionId === "string" ? { bankTransactionId: value.bankTransactionId } : {}),
      ...(typeof value.paymentSubmissionId === "string" ? { paymentSubmissionId: value.paymentSubmissionId } : {})
    });
  }
  return results;
}

/**
 * Pulls one provider page, persists every transaction idempotently, then
 * advances the opaque provider cursor. If cursor persistence fails, replaying
 * the page is safe because the database enforces provider transaction identity.
 * The scheduler must ensure only one active poller per provider/account until
 * a provider-specific distributed lease is implemented.
 */
export async function runBankReconciliationCycle(
  providerCode: string,
  adapter: BankFeedAdapter,
  cursorStore: BankFeedCursorStore,
  servicePool: Pool
): Promise<BankReconciliationCycleResult> {
  if (typeof providerCode !== "string" || providerCode.length < 2 || providerCode.length > 64) {
    throw new TypeError("Invalid bank feed provider code.");
  }
  const cursor = await cursorStore.load(providerCode);
  const page = await adapter.fetchPostedTransactions(cursor);
  if (page.providerCode !== providerCode ||
      (page.nextCursor !== null && (typeof page.nextCursor !== "string" ||
        page.nextCursor.length < 1 || page.nextCursor.length > 2048 ||
        /[\u0000-\u001f\u007f-\u009f]/u.test(page.nextCursor)))) {
    throw new Error("Unexpected or invalid bank feed page.");
  }
  const results = await reconcileAuthenticatedBankFeedPage(servicePool, page);
  const retryResponse = await servicePool.query<{ result: { processed?: number; results?: Array<Record<string, unknown>> } }>(
    "SELECT public.rinovyx_reprocess_unmatched_bank_transactions($1) AS result",
    [100]
  );
  const retryResult = retryResponse.rows[0]?.result;
  if (!retryResult || !Array.isArray(retryResult.results) ||
      typeof retryResult.processed !== "number" || retryResult.processed !== retryResult.results.length ||
      retryResult.results.some(item => !item || typeof item !== "object" ||
        !["matched", "unmatched", "duplicate"].includes(String(item.kind)))) {
    throw new Error("Bank reconciliation retry operation returned an invalid result.");
  }
  const retryOutcomes = retryResult.results;
  if (page.nextCursor !== null) await cursorStore.save(providerCode, page.nextCursor);
  return {
    providerCode,
    processedCount: results.length,
    reprocessedCount: retryResult.processed,
    matchedCount: results.filter(result => result.outcome === "matched").length +
      retryOutcomes.filter(item => item.kind === "matched").length,
    unmatchedCount: results.filter(result => result.outcome === "unmatched").length +
      retryOutcomes.filter(item => item.kind === "unmatched").length,
    duplicateCount: results.filter(result => result.outcome === "duplicate").length +
      retryOutcomes.filter(item => item.kind === "duplicate").length,
    nextCursor: page.nextCursor,
    results
  };
}
