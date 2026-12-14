import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export type RacTaskEventType =
  | "enqueued" | "leased" | "lease_renewed" | "started" | "lease_requeued" | "retry_scheduled"
  | "cancel_requested" | "succeeded" | "failed" | "cancelled"
  | "dead_letter" | "reconciliation_required";

export interface RacTaskEventRecord {
  readonly eventId: string;
  readonly taskId: string;
  readonly taskVersion: number;
  readonly eventType: RacTaskEventType;
  readonly actorType: "user" | "worker" | "system";
  readonly actorId: string;
  readonly errorCode?: string;
  readonly occurredAt: string;
}

interface RacTaskEventDbRow {
  readonly event_id: string;
  readonly task_id: string;
  readonly task_version: string | number;
  readonly event_type: RacTaskEventType;
  readonly actor_type: "user" | "worker" | "system";
  readonly actor_id: string;
  readonly error_code: string | null;
  readonly occurred_at: Date | string;
}

export class RacTaskEventRepositoryError extends Error {
  constructor() {
    super("RAC task event history could not be read.");
    this.name = "RacTaskEventRepositoryError";
  }
}

function timestamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new RacTaskEventRepositoryError();
  return date.toISOString();
}

function safeInteger(value: number | string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new RacTaskEventRepositoryError();
  return parsed;
}

export function mapRacTaskEventRow(row: RacTaskEventDbRow): RacTaskEventRecord {
  return Object.freeze({
    eventId: row.event_id,
    taskId: row.task_id,
    taskVersion: safeInteger(row.task_version),
    eventType: row.event_type,
    actorType: row.actor_type,
    actorId: row.actor_id,
    ...(row.error_code ? { errorCode: row.error_code } : {}),
    occurredAt: timestamp(row.occurred_at)
  });
}

/** Read-only task timeline; rows are written transactionally by the database trigger. */
export class PostgresRacTaskEventRepository {
  async list(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    taskId: string
  ): Promise<readonly RacTaskEventRecord[]> {
    const context = getTenantTransactionContext(transaction, principal);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
      throw new TypeError("RAC task event reference is invalid.");
    }
    const rows = await transaction.query<RacTaskEventDbRow>(
      `SELECT event_id, task_id, task_version, event_type, actor_type,
              actor_id, error_code, occurred_at
         FROM public.rac_task_events
        WHERE tenant_id = $1 AND task_id = $2::uuid
        ORDER BY task_version ASC`,
      [context.tenantId, taskId]
    );
    return Object.freeze(rows.map(mapRacTaskEventRow));
  }
}
