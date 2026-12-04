import { describe, expect, it, vi } from "vitest";
import { createTenantSqlPool, type PostgresPoolLike } from "../../src/persistence/postgres-pool-adapter.js";

describe("createTenantSqlPool", () => {
  it("adapts query results and copies readonly parameters", async () => {
    const values: unknown[] = ["tenant-a"];
    const query = vi.fn(async <Row>(_sql: string, _values?: unknown[]) => ({
      rows: [{ id: "row-1" } as Row],
      rowCount: 1
    }));
    const release = vi.fn((_error?: Error) => undefined);
    const pool: PostgresPoolLike = {
      async connect() { return { query, release }; }
    };
    const client = await createTenantSqlPool(pool).connect();
    const result = await client.query<{ id: string }>("SELECT id", values);
    values[0] = "changed";
    expect(result).toEqual({ rows: [{ id: "row-1" }], rowCount: 1 });
    expect(query).toHaveBeenCalledWith("SELECT id", ["tenant-a"]);
  });

  it("releases a healthy client without destroying it", async () => {
    const release = vi.fn((_error?: Error) => undefined);
    const pool: PostgresPoolLike = {
      async connect() {
        return {
          async query() { return { rows: [], rowCount: 0 }; },
          release
        };
      }
    };
    const client = await createTenantSqlPool(pool).connect();
    client.release(false);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it("discards an uncertain client with a generic non-secret error", async () => {
    const release = vi.fn((_error?: Error) => undefined);
    const pool: PostgresPoolLike = {
      async connect() {
        return {
          async query() { return { rows: [], rowCount: 0 }; },
          release
        };
      }
    };
    const client = await createTenantSqlPool(pool).connect();
    client.release(true);
    const error = release.mock.calls[0]?.[0] as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("Discarding an uncertain PostgreSQL client.");
    expect(error.message).not.toContain("password");
  });
});
