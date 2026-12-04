import { describe, expect, it, vi } from "vitest";
import { createSecurityAuditEvent } from "../../src/security/security-audit.js";
import { PostgresSecurityAuditSink } from "../../src/security/postgres-security-audit-sink.js";
import type { PostgresPoolLike } from "../../src/persistence/postgres-pool-adapter.js";

const correlationId = "20000000-0000-4000-8000-000000000001";
const actorUserId = "10000000-0000-4000-8000-000000000001";

function fakePool(failOn?: string, failRollback = false) {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  const release = vi.fn((_error?: Error) => undefined);
  const client = {
    async query<Row = Record<string, unknown>>(sql: string, values?: unknown[]) {
      calls.push({ sql, values });
      if ((failOn !== undefined && sql.includes(failOn)) || (failRollback && sql === "ROLLBACK")) {
        throw new Error("database password must not escape");
      }
      return { rows: [] as Row[], rowCount: 1 };
    },
    release
  };
  const pool: PostgresPoolLike = { async connect() { return client; } };
  return { pool, calls, release };
}

describe("PostgresSecurityAuditSink", () => {
  it("writes tenant events in a scoped transaction and commits before release", async () => {
    const db = fakePool();
    const event = createSecurityAuditEvent({
      type: "authorization.denied",
      outcome: "denied",
      correlationId,
      actorUserId,
      tenantId: "tenant-a",
      resourceType: "invoice",
      resourceId: "invoice-1",
      reasonCode: "permission_missing"
    });
    await new PostgresSecurityAuditSink(db.pool).append(event);
    expect(db.calls.map((call) => call.sql)).toEqual([
      "BEGIN",
      "SELECT set_config('app.tenant_id', $1, true)",
      expect.stringContaining("INSERT INTO security_audit_events"),
      "COMMIT"
    ]);
    expect(db.calls[1]?.values).toEqual(["tenant-a"]);
    expect(db.calls[2]?.values).toEqual([
      event.eventId, event.type, event.outcome, event.correlationId,
      event.actorUserId, event.tenantId, event.resourceType, event.resourceId,
      event.reasonCode, event.occurredAt
    ]);
    expect(db.release).toHaveBeenCalledWith(undefined);
  });

  it("uses an empty transaction-local tenant context for global events", async () => {
    const db = fakePool();
    const event = createSecurityAuditEvent({
      type: "authentication.failed",
      outcome: "failed",
      correlationId,
      reasonCode: "invalid_identity"
    });
    await new PostgresSecurityAuditSink(db.pool).append(event);
    expect(db.calls[1]?.values).toEqual([""]);
  });

  it("rolls back and sanitizes database failures", async () => {
    const db = fakePool("INSERT INTO security_audit_events");
    const event = createSecurityAuditEvent({
      type: "session.revoked",
      outcome: "succeeded",
      correlationId,
      actorUserId
    });
    await expect(new PostgresSecurityAuditSink(db.pool).append(event))
      .rejects.toThrow("Security audit persistence failed.");
    expect(db.calls.map((call) => call.sql)).toEqual([
      "BEGIN",
      "SELECT set_config('app.tenant_id', $1, true)",
      expect.stringContaining("INSERT INTO security_audit_events"),
      "ROLLBACK"
    ]);
    expect(db.release).toHaveBeenCalledWith(undefined);
  });

  it("discards a client when rollback fails", async () => {
    const db = fakePool("INSERT INTO security_audit_events", true);
    const event = createSecurityAuditEvent({
      type: "session.revoked",
      outcome: "succeeded",
      correlationId,
      actorUserId
    });
    await expect(new PostgresSecurityAuditSink(db.pool).append(event))
      .rejects.toThrow("Security audit persistence failed.");
    const error = db.release.mock.calls[0]?.[0];
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Discarding an uncertain PostgreSQL client.");
  });
});
