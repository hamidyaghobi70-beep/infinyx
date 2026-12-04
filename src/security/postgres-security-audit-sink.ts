import type { SecurityAuditEvent, SecurityAuditSink } from "./security-audit.js";
import type { PostgresPoolLike } from "../persistence/postgres-pool-adapter.js";

export class PostgresSecurityAuditSink implements SecurityAuditSink {
  constructor(private readonly pool: PostgresPoolLike) {}

  async append(event: SecurityAuditEvent): Promise<void> {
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
        "SELECT set_config('app.tenant_id', $1, true)",
        [event.tenantId ?? ""]
      );
      const inserted = await client.query(
        `INSERT INTO security_audit_events
          (event_id, event_type, outcome, correlation_id, actor_user_id,
           tenant_id, resource_type, resource_id, reason_code, occurred_at)
         VALUES ($1::uuid, $2, $3, $4::uuid, $5::uuid,
                 $6, $7, $8, $9, $10)`,
        [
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
        ]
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
