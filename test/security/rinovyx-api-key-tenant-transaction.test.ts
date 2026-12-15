import { describe, expect, it, vi } from "vitest";
import {
  TenantAuthorizationError,
  TenantPersistenceError,
  type TenantSqlPool,
  type TenantSqlClient,
  type TenantTransaction
} from "../../src/persistence/tenant-transaction.js";
import { withRinovyxApiKeyTenantTransaction } from "../../src/persistence/rinovyx-api-key-tenant-transaction.js";

const credential = Object.freeze({
  tenantId: "tenant-public-api",
  keyId: "0123456789abcdef01234567",
  scopes: Object.freeze(["marketing.draft"] as const)
});

function fakePool(options: { failSql?: string; failCode?: string } = {}) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const release = vi.fn();
  const client: TenantSqlClient = {
    query: async <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      if (options.failSql === sql) {
        const error = new Error("database unavailable") as Error & { code?: string };
        if (options.failCode) error.code = options.failCode;
        throw error;
      }
      return { rows: [] as Row[], rowCount: 0 };
    },
    release
  };
  const connect = vi.fn(async () => client);
  return {
    pool: { connect } as unknown as TenantSqlPool,
    calls,
    connect,
    release
  };
}

describe("RINOVYX API-key tenant transaction boundary", () => {
  it("uses a service subject without constructing an AuthenticatedPrincipal", async () => {
    const db = fakePool();
    const result = await withRinovyxApiKeyTenantTransaction(
      db.pool, credential, "marketing.draft",
      async transaction => {
        await transaction.query("SELECT tenant_private_data");
        return "ok";
      }
    );

    expect(result).toBe("ok");
    expect(db.calls.map(call => call.sql)).toEqual([
      "BEGIN",
      "SELECT set_config('app.tenant_id', $1, true)",
      "SELECT set_config('app.user_id', $1, true)",
      "SELECT tenant_private_data",
      "COMMIT"
    ]);
    expect(db.calls[1]?.values).toEqual([credential.tenantId]);
    expect(db.calls[2]?.values).toEqual(["api-key:" + credential.keyId]);
    expect(db.release).toHaveBeenCalledWith(false);
  });

  it("rejects a missing scope before opening a database connection", async () => {
    const db = fakePool();
    await expect(withRinovyxApiKeyTenantTransaction(
      db.pool, credential, "marketing.performance.read", async () => "no"
    )).rejects.toBeInstanceOf(TenantAuthorizationError);
    expect(db.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed tenant and key identifiers before opening a connection", async () => {
    const db = fakePool();
    await expect(withRinovyxApiKeyTenantTransaction(
      db.pool, { ...credential, tenantId: " " }, "marketing.draft", async () => "no"
    )).rejects.toBeInstanceOf(TenantAuthorizationError);
    await expect(withRinovyxApiKeyTenantTransaction(
      db.pool, { ...credential, keyId: "not-a-key" }, "marketing.draft", async () => "no"
    )).rejects.toBeInstanceOf(TenantAuthorizationError);
    expect(db.connect).not.toHaveBeenCalled();
  });

  it("rolls back and releases when application work fails", async () => {
    const db = fakePool();
    await expect(withRinovyxApiKeyTenantTransaction(
      db.pool, credential, "marketing.draft",
      async () => { throw new Error("work failed"); }
    )).rejects.toThrow("work failed");
    expect(db.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(db.release).toHaveBeenCalledWith(false);
  });

  it("fails closed and rolls back when a tenant query fails", async () => {
    const db = fakePool({ failSql: "SELECT tenant_private_data" });
    await expect(withRinovyxApiKeyTenantTransaction(
      db.pool, credential, "marketing.draft",
      transaction => transaction.query("SELECT tenant_private_data")
    )).rejects.toBeInstanceOf(TenantPersistenceError);
    expect(db.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(db.release).toHaveBeenCalledWith(false);
  });

  it("preserves only the safe unique-conflict code for idempotency classification", async () => {
    const db = fakePool({ failSql: "SELECT conflicting_reservation", failCode: "23505" });
    await expect(withRinovyxApiKeyTenantTransaction(
      db.pool, credential, "marketing.draft",
      transaction => transaction.query("SELECT conflicting_reservation")
    )).rejects.toMatchObject({ databaseCode: "23505" });
  });

  it("invalidates the transaction handle after commit", async () => {
    const db = fakePool();
    let retained: TenantTransaction | undefined;
    await withRinovyxApiKeyTenantTransaction(
      db.pool, credential, "marketing.draft",
      async transaction => { retained = transaction; }
    );
    await expect(retained!.query("SELECT after_commit")).rejects.toBeInstanceOf(TenantPersistenceError);
    expect(db.calls.some(call => call.sql === "SELECT after_commit")).toBe(false);
  });
});
