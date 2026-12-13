import { describe, expect, it, vi } from "vitest";
import { PostgresBankFeedCursorStore, PostgresBankFeedLeaseStore, reconcileAuthenticatedBankFeedPage, runBankReconciliationCycle } from "../../src/finance/bank-reconciliation-worker.js";
import type { VerifiedBankTransaction } from "../../src/finance/bank-reconciliation.js";

const transaction: VerifiedBankTransaction & { readonly postedAt: string } = {
  provider: "bank-melli",
  destinationAccountFingerprint: "b".repeat(64),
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
      "bank-melli", "b".repeat(64), "trace-001", "payment-001", "1000", "IRR",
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

  it("rejects malformed bank evidence identifiers and payload digests before database access", async () => {
    const query = vi.fn();
    await expect(reconcileAuthenticatedBankFeedPage({ query } as never, {
      providerCode: "bank-melli", transactions: [{ ...transaction, payloadDigest: "bad" }], nextCursor: null
    })).rejects.toThrow("non-canonical");
    await expect(reconcileAuthenticatedBankFeedPage({ query } as never, {
      providerCode: "bank-melli", transactions: [{ ...transaction, externalTransactionId: " trace-001 " }], nextCursor: null
    })).rejects.toThrow("non-canonical");
    await expect(reconcileAuthenticatedBankFeedPage({ query } as never, {
      providerCode: "bank-melli", transactions: [{ ...transaction, postedAt: "2026-12-13T08:29:00.000Z" }], nextCursor: null
    })).rejects.toThrow("non-canonical");
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects bank feed pages above the bounded transaction count", async () => {
    const query = vi.fn();
    await expect(reconcileAuthenticatedBankFeedPage({ query } as never, {
      providerCode: "bank-melli",
      transactions: Array.from({ length: 1001 }, () => transaction),
      nextCursor: null
    })).rejects.toThrow("Invalid authenticated bank feed page");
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

it("loads and advances the opaque cursor only through restricted database functions", async () => {
  const query = vi.fn()
    .mockResolvedValueOnce({ rows: [{ cursor: "cursor-1" }] })
    .mockResolvedValueOnce({ rows: [] });
  const store = new PostgresBankFeedCursorStore({ query } as never, "a".repeat(64));
  expect(await store.load("bank-melli")).toBe("cursor-1");
  await store.save("bank-melli", "cursor-2");
  expect(query).toHaveBeenNthCalledWith(1,
    "SELECT public.rinovyx_get_bank_feed_cursor($1, $2) AS cursor",
    ["bank-melli", "a".repeat(64)]);
  expect(query).toHaveBeenNthCalledWith(2,
    "SELECT public.rinovyx_advance_bank_feed_cursor($1, $2, $3)",
    ["bank-melli", "a".repeat(64), "cursor-2"]);
});

it("acquires and releases a provider-scoped database lease", async () => {
  const query = vi.fn()
    .mockResolvedValueOnce({ rows: [{ acquired: true }] })
    .mockResolvedValueOnce({ rows: [{ released: true }] });
  const store = new PostgresBankFeedLeaseStore({ query } as never, "a".repeat(64));
  const ownerId = "00000000-0000-4000-8000-000000000001";
  expect(await store.acquire("bank-melli", ownerId, 900)).toBe(true);
  expect(await store.release("bank-melli", ownerId)).toBe(true);
  expect(query).toHaveBeenNthCalledWith(1,
    "SELECT public.rinovyx_acquire_bank_reconciliation_lease($1, $2, $3::uuid, $4) AS acquired",
    ["bank-melli", "a".repeat(64), ownerId, 900]);
  expect(query).toHaveBeenNthCalledWith(2,
    "SELECT public.rinovyx_release_bank_reconciliation_lease($1, $2, $3::uuid) AS released",
    ["bank-melli", "a".repeat(64), ownerId]);
});

it("does not fetch or advance a bank feed when another worker owns the lease", async () => {
  const adapter = { fetchPostedTransactions: vi.fn() };
  const cursorStore = { load: vi.fn(), save: vi.fn() };
  const leaseStore = { acquire: vi.fn(async () => false), release: vi.fn() };
  const servicePool = { query: vi.fn() };
  const result = await runBankReconciliationCycle(
    "bank-melli", adapter, cursorStore, leaseStore,
    "00000000-0000-4000-8000-000000000001", servicePool as never
  );
  expect(result).toMatchObject({
    providerCode: "bank-melli", leaseAcquired: false, processedCount: 0,
    reprocessedCount: 0, matchedCount: 0, unmatchedCount: 0, duplicateCount: 0
  });
  expect(adapter.fetchPostedTransactions).not.toHaveBeenCalled();
  expect(cursorStore.load).not.toHaveBeenCalled();
  expect(cursorStore.save).not.toHaveBeenCalled();
  expect(servicePool.query).not.toHaveBeenCalled();
  expect(leaseStore.release).not.toHaveBeenCalled();
});

it("releases the lease after a provider failure without advancing the cursor", async () => {
  const cursorStore = { load: vi.fn(async () => "cursor-1"), save: vi.fn() };
  const adapter = { fetchPostedTransactions: vi.fn(async () => { throw new Error("provider unavailable"); }) };
  const leaseStore = { acquire: vi.fn(async () => true), release: vi.fn(async () => true) };
  await expect(runBankReconciliationCycle(
    "bank-melli", adapter, cursorStore, leaseStore,
    "00000000-0000-4000-8000-000000000001", { query: vi.fn() } as never
  )).rejects.toThrow("provider unavailable");
  expect(cursorStore.save).not.toHaveBeenCalled();
  expect(leaseStore.release).toHaveBeenCalledOnce();
});

it("processes a page before advancing the cursor and reports reconciliation totals", async () => {
  const order: string[] = [];
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("rinovyx_reprocess_unmatched_bank_transactions")) {
      order.push("reprocess");
      return { rows: [{ result: { processed: 0, results: [] } }] };
    }
    order.push("reconcile");
    return { rows: [{ result: { kind: "matched", bankTransactionId: "bank-tx-1" } }] };
  });
  const adapter = {
    fetchPostedTransactions: vi.fn(async (cursor: string | null) => {
      expect(cursor).toBe("cursor-1");
      return { providerCode: "bank-melli", transactions: [transaction], nextCursor: "cursor-2" };
    })
  };
  const cursorStore = {
    load: vi.fn(async () => "cursor-1"),
    save: vi.fn(async () => { order.push("advance"); })
  };
  const leaseStore = {
    acquire: vi.fn(async () => { order.push("lease"); return true; }),
    release: vi.fn(async () => { order.push("release"); return true; })
  };
  const result = await runBankReconciliationCycle(
    "bank-melli", adapter, cursorStore, leaseStore,
    "00000000-0000-4000-8000-000000000001", { query } as never
  );
  expect(order).toEqual(["lease", "reconcile", "reprocess", "lease", "advance", "release"]);
  expect(result).toMatchObject({
    providerCode: "bank-melli", leaseAcquired: true, processedCount: 1, reprocessedCount: 0, matchedCount: 1,
    unmatchedCount: 0, duplicateCount: 0, nextCursor: "cursor-2"
  });
});
