import { describe, expect, it, vi } from "vitest";
import { AuthenticationError, type AuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";
import { createTestPrincipal } from "../security/test-principal.js";
import {
  TenantPersistenceError,
  type SqlQueryResult,
  type TenantSqlClient,
  type TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";
import { listActiveUserWorkspaces } from "../../src/persistence/workspace-directory.js";

async function makePrincipal(userId = "10000000-0000-4000-8000-000000000001") {
  return createTestPrincipal({
    issuer: "https://issuer.rinovyx.test",
    audience: "rinovyx-api",
    subject: "workspace-directory-test",
    userId
  });
}

function fakePool(rows = [{
  tenant_id: "store-a",
  membership_id: "00000000-0000-4000-8000-000000000001",
  role: "manager",
  generation: 1,
  version: "2",
  name: "Store A"
}]) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let releaseCount = 0;
  let destroyed = false;
  let failSql: string | undefined;
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql === failSql) throw new Error("database detail must not escape");
      return { rows: (sql.startsWith("SELECT membership.tenant_id") ? rows : []) as Row[], rowCount: rows.length };
    },
    release(destroy?: boolean) { releaseCount += 1; destroyed = destroy === true; }
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return {
    pool, calls,
    get releaseCount() { return releaseCount; },
    get destroyed() { return destroyed; },
    fail(sql: string) { failSql = sql; }
  };
}

describe("listActiveUserWorkspaces", () => {
  it("sets user context from the trusted principal and returns minimal active workspace data", async () => {
    const principal = await makePrincipal();
    const db = fakePool();
    const result = await listActiveUserWorkspaces(db.pool, principal);
    expect(result).toEqual([{
      tenantId: "store-a", membershipId: "00000000-0000-4000-8000-000000000001",
      role: "manager", generation: 1, version: "2", name: "Store A"
    }]);
    expect(db.calls.map(call => call.sql)).toEqual([
      "BEGIN READ ONLY",
      "SELECT set_config('app.user_id', $1, true)",
      expect.stringContaining("FROM tenant_memberships AS membership"),
      "COMMIT"
    ]);
    expect(db.calls[1]?.values).toEqual([principal.userId]);
    expect(db.calls[2]?.values).toEqual([principal.userId]);
    expect(db.releaseCount).toBe(1);
    expect(db.destroyed).toBe(false);
  });

  it("returns an empty list without inventing workspace data", async () => {
    const db = fakePool([]);
    await expect(listActiveUserWorkspaces(db.pool, await makePrincipal())).resolves.toEqual([]);
  });

  it("rejects a forged principal before acquiring a pooled connection", async () => {
    const db = fakePool();
    const connect = vi.spyOn(db.pool, "connect");
    await expect(listActiveUserWorkspaces(db.pool, { userId: "x" } as AuthenticatedPrincipal))
      .rejects.toBeInstanceOf(AuthenticationError);
    expect(connect).not.toHaveBeenCalled();
    expect(db.calls).toHaveLength(0);
  });

  it("rolls back and releases on query failure without leaking database details", async () => {
    const db = fakePool();
    db.fail("SELECT set_config('app.user_id', $1, true)");
    await expect(listActiveUserWorkspaces(db.pool, await makePrincipal()))
      .rejects.toBeInstanceOf(TenantPersistenceError);
    expect(db.calls.map(call => call.sql)).toEqual([
      "BEGIN READ ONLY", "SELECT set_config('app.user_id', $1, true)", "ROLLBACK"
    ]);
    expect(db.releaseCount).toBe(1);
  });

  it("destroys the pooled client when rollback fails", async () => {
    const db = fakePool();
    db.fail("ROLLBACK");
    const original = db.pool.connect;
    db.pool.connect = async () => ({
      query: async <Row>(sql: string, values?: readonly unknown[]) => {
        if (sql === "ROLLBACK") throw new Error("rollback failed");
        if (sql.startsWith("SELECT membership.tenant_id")) throw new Error("query failed");
        return { rows: [] as Row[], rowCount: 0 };
      },
      release: (destroy?: boolean) => { expect(destroy).toBe(true); }
    });
    await expect(listActiveUserWorkspaces(db.pool, await makePrincipal()))
      .rejects.toBeInstanceOf(TenantPersistenceError);
    db.pool.connect = original;
  });
});
