import { randomUUID } from "node:crypto";
import { getTenantTransactionContext, type TenantTransaction } from "../persistence/tenant-transaction.js";
import type {
  RinovyxAgenticLedger,
  RinovyxAgenticOperation,
  RinovyxAgenticStoredResult,
  RinovyxAgenticUsage
} from "../core/rinovyx-agentic-marketing-engine.js";

interface ReservationRow {
  reservation_id: string;
  replay: boolean;
}
interface CompletedRow {
  result: unknown;
  usage_quantity: string | number;
  usage_unit: RinovyxAgenticUsage["unit"];
}

function assertTenant(transaction: TenantTransaction, tenantId: string): void {
  const context = getTenantTransactionContext(transaction);
  if (!tenantId || context.tenantId !== tenantId) {
    throw new Error("Agentic ledger tenant does not match the authenticated transaction.");
  }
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

/** Creates a ledger bound to one live, authenticated tenant transaction. */
export function createPostgresRinovyxAgenticLedger(
  transaction: TenantTransaction
): RinovyxAgenticLedger {
  const context = getTenantTransactionContext(transaction);
  const tenantId = context.tenantId;
  return Object.freeze({
    async reserve(input: {
      tenantId: string;
      operationId: string;
      idempotencyKey: string;
      fingerprint: string;
      operation: RinovyxAgenticOperation;
    }): Promise<{ reservationId: string; replay?: boolean } | null> {
      assertTenant(transaction, input.tenantId);
      const rows = await transaction.query<ReservationRow>(
        `SELECT reservation_id::text, replay
           FROM public.rinovyx_agentic_engine_reserve($1,$2,$3,$4,$5,$6::uuid)`,
        [tenantId, input.operationId, input.idempotencyKey, input.operation, input.fingerprint, randomUUID()]
      );
      const row = rows[0];
      if (!row) return null;
      if (typeof row.replay !== "boolean" || !row.reservation_id) {
        throw new Error("Agentic operation reservation returned an invalid database receipt.");
      }
      return Object.freeze({ reservationId: row.reservation_id, replay: row.replay });
    },

    async markDispatched(input: { tenantId: string; reservationId: string; fingerprint: string }): Promise<boolean> {
      assertTenant(transaction, input.tenantId);
      const rows = await transaction.query<{ dispatched: boolean }>(
        "SELECT public.rinovyx_agentic_engine_mark_dispatched($1,$2::uuid,$3) AS dispatched",
        [tenantId, input.reservationId, input.fingerprint]
      );
      return rows[0]?.dispatched === true;
    },

    async complete(input: {
      tenantId: string;
      reservationId: string;
      fingerprint: string;
      usage: RinovyxAgenticUsage;
      resultFingerprint: string;
      result: unknown;
    }): Promise<void> {
      assertTenant(transaction, input.tenantId);
      if (!Number.isSafeInteger(input.usage.quantity) || input.usage.quantity < 0 ||
          !["operation", "token", "event"].includes(input.usage.unit)) {
        throw new RangeError("Agentic usage receipt is invalid.");
      }
      const result = serializeResult(input.result);
      await transaction.query(
        "SELECT public.rinovyx_agentic_engine_complete($1,$2::uuid,$3,$4,$5,$6,$7::jsonb)",
        [tenantId, input.reservationId, input.fingerprint, input.usage.quantity,
          input.usage.unit, input.resultFingerprint, result]
      );
    },

    async getCompleted(input: {
      tenantId: string;
      operationId: string;
      fingerprint: string;
    }): Promise<RinovyxAgenticStoredResult | null> {
      assertTenant(transaction, input.tenantId);
      const rows = await transaction.query<CompletedRow>(
        `SELECT result, usage_quantity::text, usage_unit
           FROM public.rinovyx_agentic_engine_get_completed($1,$2,$3)`,
        [tenantId, input.operationId, input.fingerprint]
      );
      const row = rows[0];
      if (!row) return null;
      if (row.result === undefined || row.result === null) {
        throw new Error("Completed agentic operation has no persisted result.");
      }
      return Object.freeze({ output: row.result, usage: mapUsage(row.usage_quantity, row.usage_unit) });
    },

    async markUnknown(input: { tenantId: string; reservationId: string; fingerprint: string }): Promise<void> {
      assertTenant(transaction, input.tenantId);
      await transaction.query(
        "SELECT public.rinovyx_agentic_engine_mark_unknown($1,$2::uuid,$3)",
        [tenantId, input.reservationId, input.fingerprint]
      );
    }
  });
}
