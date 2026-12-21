import { describe, expect, it, vi } from "vitest";
import { createSecurityAuditEvent, recordSecurityAuditEvent } from "../../src/security/security-audit.js";
import { PostgresSecurityAuditSink } from "../../src/security/postgres-security-audit-sink.js";
import type { PostgresPoolLike } from "../../src/persistence/postgres-pool-adapter.js";
import { createTenantSqlPool } from "../../src/persistence/postgres-pool-adapter.js";
import { withTenantTransaction } from "../../src/persistence/tenant-transaction.js";
import { createTestPrincipal } from "./test-principal.js";

const correlationId = "20000000-0000-4000-8000-000000000001";
const actorUserId = "10000000-0000-4000-8000-000000000001";
const tenantA = "tenant-a";
const tenantB = "tenant-b";

function fakePool(failOn?: string, failRollback = false) {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  const release = vi.fn((_error?: Error) => undefined);
  const connect = vi.fn(async () => ({
    async query<Row = Record<string, unknown>>(sql: string, values?: unknown[]) {
      calls.push({ sql, values });
      if ((failOn !== undefined && sql.includes(failOn)) ||
          (failRollback && sql === "ROLLBACK")) {
        throw new Error("database password must not escape");
      }
      let rows: unknown[] = [];
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        rows = [{
          membership_id: "30000000-0000-4000-8000-000000000001",
          role: "viewer",
          status: "active",
          generation: 1,
          version: 1
        }];
      } else if (sql.includes("INSERT INTO security_audit_events")) {
        rows = [{ event_id: values?.[0] }];
      }
      return { rows: rows as Row[], rowCount: rows.length };
    },
    release
  }));
  const pool: PostgresPoolLike = { connect };
  return { pool, calls, release, connect };
}

async function principal() {
  return createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "user-subject",
    userId: actorUserId
  });
}

describe("PostgresSecurityAuditSink", () => {
  it("writes tenant events inside the already-authorized tenant transaction", async () => {
    const db = fakePool();
    const sink = new PostgresSecurityAuditSink(db.pool);
    const user = await principal();
    const eventInput = {
      type: "authorization.denied" as const,
      outcome: "denied" as const,
      correlationId,
      actorUserId,
      tenantId: tenantA,
      resourceType: "invoice",
      resourceId: "invoice-1",
      reasonCode: "permission_missing" as const
    };

    await withTenantTransaction(
      createTenantSqlPool(db.pool),
      user,
      tenantA,
      async (transaction) => {
        await recordSecurityAuditEvent(sink, eventInput, transaction);
      }
    );

    expect(db.connect).toHaveBeenCalledTimes(1);
    expect(db.calls.map((call) => call.sql)).toEqual([
      "BEGIN",
      "SELECT set_config('app.tenant_id', $1, true)",
      "SELECT set_config('app.user_id', $1, true)",
      expect.stringContaining("infinyx_get_current_tenant_membership"),
      expect.stringContaining("INSERT INTO security_audit_events"),
      "COMMIT"
    ]);
    expect(db.calls[4]?.values?.[5]).toBe(tenantA);
    expect(db.release).toHaveBeenCalledWith(undefined);
  });

  it("rejects tenant events without a trusted tenant transaction", async () => {
    const db = fakePool();
    const event = createSecurityAuditEvent({
      type: "authorization.denied",
      outcome: "denied",
      correlationId,
      actorUserId,
      tenantId: tenantA
    });
    await expect(new PostgresSecurityAuditSink(db.pool).append(event))
      .rejects.toThrow("Security audit persistence failed.");
    expect(db.connect).not.toHaveBeenCalled();
  });

  it("rejects a tenant event whose tenant or actor differs from transaction context", async () => {
    const db = fakePool();
    const sink = new PostgresSecurityAuditSink(db.pool);
    const user = await principal();
    const event = createSecurityAuditEvent({
      type: "authorization.denied",
      outcome: "denied",
      correlationId,
      actorUserId,
      tenantId: tenantB
    });
    await expect(withTenantTransaction(
      createTenantSqlPool(db.pool),
      user,
      tenantA,
      async (transaction) => sink.append(event, transaction)
    )).rejects.toThrow("Security audit persistence failed.");
    expect(db.calls.some((call) => call.sql.includes("INSERT INTO security_audit_events"))).toBe(false);
    expect(db.calls.at(-1)?.sql).toBe("ROLLBACK");
  });

  it("writes global events only with an empty tenant context", async () => {
    const db = fakePool();
    const event = createSecurityAuditEvent({
      type: "authentication.failed",
      outcome: "failed",
      correlationId,
      reasonCode: "invalid_identity"
    });
    await new PostgresSecurityAuditSink(db.pool).append(event);
    expect(db.calls.map((call) => call.sql)).toEqual([
      "BEGIN",
      "SELECT set_config('app.tenant_id', '', true)",
      expect.stringContaining("INSERT INTO security_audit_events"),
      "COMMIT"
    ]);
    expect(db.calls[1]?.values).toBeUndefined();
  });

  it("rolls back and sanitizes global database failures", async () => {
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
      "SELECT set_config('app.tenant_id', '', true)",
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
