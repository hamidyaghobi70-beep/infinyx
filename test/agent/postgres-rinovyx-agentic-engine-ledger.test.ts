import { describe, expect, it, vi } from "vitest";
import type { TenantTransaction } from "../../src/persistence/tenant-transaction.js";
import { createPostgresRinovyxAgenticLedger } from "../../src/agent/postgres-rinovyx-agentic-engine-ledger.js";

function fixture() {
  const calls: Array<{ tenantId: string; permission: "marketing.manage" | "marketing.read"; sql: string; values: readonly unknown[] }> = [];
  let transactions = 0;
  const runner = vi.fn(async <Result>(
    tenantId: string,
    permission: "marketing.manage" | "marketing.read",
    work: (transaction: TenantTransaction) => Promise<Result>
  ): Promise<Result> => {
    transactions += 1;
    const transaction: TenantTransaction = {
      query: async <Row = Record<string, unknown>>(sql: string, values: readonly unknown[] = []) => {
        calls.push({ tenantId, permission, sql, values });
        let rows: unknown[] = [];
        if (sql.includes("rinovyx_agentic_engine_reserve")) {
          rows = [{ reservation_id: "00000000-0000-4000-8000-000000000001", replay: false }];
        } else if (sql.includes("rinovyx_agentic_engine_mark_dispatched")) {
          rows = [{ dispatched: true }];
        } else if (sql.includes("rinovyx_agentic_engine_get_completed")) {
          rows = [{ result: { caption: "draft" }, usage_quantity: "1", usage_unit: "operation" }];
        }
        return rows as readonly Row[];
      }
    };
    return work(transaction);
  });
  return { calls, runner, get transactions() { return transactions; } };
}

describe("PostgreSQL agentic engine ledger adapter", () => {
  it("uses a separate short authorized tenant transaction for every ledger operation", async () => {
    const f = fixture();
    const ledger = createPostgresRinovyxAgenticLedger("tenant-a", f.runner);
    const reservation = await ledger.reserve({
      tenantId: "tenant-a", operationId: "op-1", idempotencyKey: "key-1",
      fingerprint: "a".repeat(64), operation: "marketing_draft"
    });
    expect(reservation).toMatchObject({ reservationId: "00000000-0000-4000-8000-000000000001", replay: false });
    await expect(ledger.markDispatched({
      tenantId: "tenant-a", reservationId: reservation!.reservationId, fingerprint: "a".repeat(64)
    })).resolves.toBe(true);
    await ledger.complete({
      tenantId: "tenant-a", reservationId: reservation!.reservationId, fingerprint: "a".repeat(64),
      usage: { quantity: 1, unit: "operation" }, resultFingerprint: "b".repeat(64), result: { caption: "draft" }
    });
    await expect(ledger.getCompleted({
      tenantId: "tenant-a", operationId: "op-1", fingerprint: "a".repeat(64)
    })).resolves.toEqual({ output: { caption: "draft" }, usage: { quantity: 1, unit: "operation" } });
    await ledger.markUnknown({
      tenantId: "tenant-a", reservationId: reservation!.reservationId, fingerprint: "a".repeat(64)
    });
    expect(f.transactions).toBe(5);
    expect(f.runner).toHaveBeenCalledTimes(5);
    expect(f.calls.every(call => call.tenantId === "tenant-a")).toBe(true);
    expect(f.calls[0]?.sql).toContain("rinovyx_agentic_engine_reserve_with_quota");
    expect(f.calls.map(call => call.permission)).toEqual([
      "marketing.manage", "marketing.manage", "marketing.read", "marketing.read", "marketing.read"
    ]);
  });

  it("rejects tenant mismatch before opening a database transaction", async () => {
    const f = fixture();
    const ledger = createPostgresRinovyxAgenticLedger("tenant-a", f.runner);
    await expect(ledger.reserve({
      tenantId: "tenant-b", operationId: "op-1", idempotencyKey: "key-1",
      fingerprint: "a".repeat(64), operation: "marketing_draft"
    })).rejects.toThrow(/tenant mismatch/);
    expect(f.runner).not.toHaveBeenCalled();
  });

  it("does not accept non-JSON result values or invalid usage receipts", async () => {
    const f = fixture();
    const ledger = createPostgresRinovyxAgenticLedger("tenant-a", f.runner);
    await expect(ledger.complete({
      tenantId: "tenant-a", reservationId: "00000000-0000-4000-8000-000000000001",
      fingerprint: "a".repeat(64), usage: { quantity: 1, unit: "operation" },
      resultFingerprint: "b".repeat(64), result: undefined
    })).rejects.toThrow(/JSON serializable/);
    await expect(ledger.complete({
      tenantId: "tenant-a", reservationId: "00000000-0000-4000-8000-000000000001",
      fingerprint: "a".repeat(64), usage: { quantity: -1, unit: "operation" },
      resultFingerprint: "b".repeat(64), result: { ok: true }
    })).rejects.toThrow(/usage receipt/);
    expect(f.runner).not.toHaveBeenCalled();
  });
});
