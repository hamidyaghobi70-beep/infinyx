import { randomUUID } from "node:crypto";
import { TenantPersistenceError, type TenantTransaction } from "../persistence/tenant-transaction.js";
import {
  RinovyxAgenticIdempotencyConflictError,
  type RinovyxAgenticLedger,
  type RinovyxAgenticOperation,
  type RinovyxAgenticStoredResult,
  type RinovyxAgenticUsage
} from "../core/rinovyx-agentic-marketing-engine.js";

export type RinovyxAgenticTenantTransactionRunner = <Result>(
  tenantId: string,
  permission: "marketing.manage" | "marketing.read",
  work: (transaction: TenantTransaction) => Promise<Result>
) => Promise<Result>;

interface ReservationRow { reservation_id: string; replay: boolean; }
interface CompletedRow {
  result: unknown;
  usage_quantity: string | number;
  usage_unit: RinovyxAgenticUsage["unit"];
}

function serializeResult(result: unknown): string {
  const serialized = JSON.stringify(result);
  if (serialized === undefined) throw new TypeError("Agentic result must be JSON serializable.");
  return serialized;
}
function mapUsage(quantity: string | number, unit: RinovyxAgenticUsage["unit"]): RinovyxAgenticUsage {
  const parsed = typeof quantity === "number" ? quantity : Number(quantity);
  if (!Number.isSafeInteger(parsed) || parsed < 0 ||
      (unit !== "operation" && unit !== "token" && unit !== "event")) {
    throw new RangeError("Persisted agentic usage is invalid.");
  }
  return Object.freeze({ quantity: parsed, unit });
}

/**
 * The supplied runner is a security boundary: bind it to an authenticated principal and
 * implement it with runAuthorizedTenantOperation/withTenantTransaction. Never pass a
 * raw pool.query callback or trust a tenant ID taken only from request data.
 *
 * Each ledger call owns a short tenant transaction. The engine can therefore
 * call an external model between reserve/dispatch/complete without holding a
 * database connection or transaction open across network I/O.
 */
export function createPostgresRinovyxAgenticLedger(
  tenantId: string,
  runInTenantTransaction: RinovyxAgenticTenantTransactionRunner
): RinovyxAgenticLedger {
  if (!tenantId || tenantId.trim().length === 0) throw new TypeError("A tenant scope is required.");
  const run = <Result>(permission: "marketing.manage" | "marketing.read", work: (transaction: TenantTransaction) => Promise<Result>) =>
    runInTenantTransaction(tenantId, permission, work);

  return Object.freeze({
    async reserve(input: {
      tenantId: string; operationId: string; idempotencyKey: string;
      fingerprint: string; operation: RinovyxAgenticOperation;
    }): Promise<{ reservationId: string; replay?: boolean } | null> {
      if (input.tenantId !== tenantId) throw new Error("Agentic ledger tenant mismatch.");
      return run("marketing.manage", async transaction => {
        let rows: readonly ReservationRow[];
        try {
          rows = await transaction.query<ReservationRow>(
            `SELECT reservation_id::text, replay
               FROM public.rinovyx_agentic_engine_reserve_with_quota($1,$2,$3,$4,$5,$6::uuid)`,
            [tenantId, input.operationId, input.idempotencyKey, input.operation, input.fingerprint, randomUUID()]
          );
        } catch (error) {
          if (error instanceof TenantPersistenceError && error.databaseCode === "23505") {
            throw new RinovyxAgenticIdempotencyConflictError();
          }
          throw error;
        }
        const row = rows[0];
        if (!row) return null;
        if (typeof row.replay !== "boolean" || !row.reservation_id) {
          throw new Error("Agentic operation reservation returned an invalid database receipt.");
        }
        return Object.freeze({ reservationId: row.reservation_id, replay: row.replay });
      });
    },

    async markDispatched(input: { tenantId: string; reservationId: string; fingerprint: string }): Promise<boolean> {
      if (input.tenantId !== tenantId) throw new Error("Agentic ledger tenant mismatch.");
      return run("marketing.manage", async transaction => {
        const rows = await transaction.query<{ dispatched: boolean }>(
          "SELECT public.rinovyx_agentic_engine_mark_dispatched($1,$2::uuid,$3) AS dispatched",
          [tenantId, input.reservationId, input.fingerprint]
        );
        return rows[0]?.dispatched === true;
      });
    },

    async complete(input: {
      tenantId: string; reservationId: string; fingerprint: string;
      usage: RinovyxAgenticUsage; resultFingerprint: string; result: unknown;
    }): Promise<void> {
      if (input.tenantId !== tenantId) throw new Error("Agentic ledger tenant mismatch.");
      if (!Number.isSafeInteger(input.usage.quantity) || input.usage.quantity < 0 ||
          !["operation", "token", "event"].includes(input.usage.unit)) {
        throw new RangeError("Agentic usage receipt is invalid.");
      }
      const result = serializeResult(input.result);
      await run("marketing.read", async transaction => {
        await transaction.query(
          "SELECT public.rinovyx_agentic_engine_complete($1,$2::uuid,$3,$4,$5,$6,$7::jsonb)",
          [tenantId, input.reservationId, input.fingerprint, input.usage.quantity,
            input.usage.unit, input.resultFingerprint, result]
        );
      });
    },

    async getCompleted(input: {
      tenantId: string; operationId: string; fingerprint: string;
    }): Promise<RinovyxAgenticStoredResult | null> {
      if (input.tenantId !== tenantId) throw new Error("Agentic ledger tenant mismatch.");
      return run("marketing.read", async transaction => {
        const rows = await transaction.query<CompletedRow>(
          `SELECT result, usage_quantity::text, usage_unit
             FROM public.rinovyx_agentic_engine_get_completed($1,$2,$3)`,
          [tenantId, input.operationId, input.fingerprint]
        );
        const row = rows[0];
        if (!row) return null;
        if (row.result === undefined) {
          throw new Error("Completed agentic operation has no persisted result.");
        }
        return Object.freeze({ output: row.result, usage: mapUsage(row.usage_quantity, row.usage_unit) });
      });
    },

    async markUnknown(input: { tenantId: string; reservationId: string; fingerprint: string }): Promise<void> {
      if (input.tenantId !== tenantId) throw new Error("Agentic ledger tenant mismatch.");
      await run("marketing.read", async transaction => {
        await transaction.query(
          "SELECT public.rinovyx_agentic_engine_mark_unknown($1,$2::uuid,$3)",
          [tenantId, input.reservationId, input.fingerprint]
        );
      });
    }
  });
}
