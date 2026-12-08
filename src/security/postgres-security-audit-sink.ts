import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import type { SecurityAuditEvent, SecurityAuditSink } from "./security-audit.js";
import type { PostgresPoolLike } from "../persistence/postgres-pool-adapter.js";

const INSERT_SQL = `INSERT INTO security_audit_events
  (event_id, event_type, outcome, correlation_id, actor_user_id,
   tenant_id, resource_type, resource_id, reason_code, occurred_at)
 VALUES ($1::uuid, $2, $3, $4::uuid, $5::uuid,
         $6, $7, $8, $9, $10)
 RETURNING event_id`;

function insertValues(event: SecurityAuditEvent): unknown[] {
  return [
    event.eventId,
    event.type,
    event.outcome,
    event.correlationId,
    event.actorUserId,
    event.tenantId,
    event.resourceType,
    event.resourceId,
    event.reasonCode,
    event.occurredAt
  ];
}

export class PostgresSecurityAuditSink implements SecurityAuditSink {
  constructor(private readonly pool: PostgresPoolLike) {}

  async append(event: SecurityAuditEvent, transaction?: TenantTransaction): Promise<void> {
    if (event.tenantId !== null) {
      if (!transaction) throw new Error("Security audit persistence failed.");
      try {
        const context = getTenantTransactionContext(transaction);
        if (context.tenantId !== event.tenantId ||
            (event.actorUserId !== null && context.userId !== event.actorUserId)) {
          throw new Error("Security audit context mismatch.");
        }
        const rows = await transaction.query<{ event_id: string }>(
          INSERT_SQL,
          insertValues(event)
        );
        if (rows.length !== 1) throw new Error("Security audit insert was not confirmed.");
        return;
      } catch {
        throw new Error("Security audit persistence failed.");
      }
    }

    // Global events have no tenant scope; never derive RLS context from event input.
    if (transaction) throw new Error("Security audit persistence failed.");
    let client: Awaited<ReturnType<PostgresPoolLike["connect"]>>;
    try {
      client = await this.pool.connect();
    } catch {
      throw new Error("Security audit persistence failed.");
    }

    let transactionOpen = false;
    let destroyClient = false;
    try {
      await client.query("BEGIN");
      transactionOpen = true;
      await client.query(
        "SELECT set_config('app.tenant_id', '', true)"
      );
      const inserted = await client.query(
        INSERT_SQL,
        insertValues(event)
      );
      if (inserted.rowCount !== 1) throw new Error("Security audit insert was not confirmed.");
      await client.query("COMMIT");
      transactionOpen = false;
    } catch {
      if (transactionOpen) {
        try {
          await client.query("ROLLBACK");
        } catch {
          destroyClient = true;
        }
      }
      throw new Error("Security audit persistence failed.");
    } finally {
      try {
        client.release(
          destroyClient
            ? new Error("Discarding an uncertain PostgreSQL client.")
            : undefined
        );
      } catch {
        // Preserve the append result.
      }
    }
  }
}
