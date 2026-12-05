import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import {
  assertRinovyxSchemaReady,
  RinovyxSchemaReadinessError
} from "../../src/persistence/rinovyx-schema-readiness.js";

function fakePool(missing: readonly string[] = []): Pick<Pool, "query"> {
  return {
    query: vi.fn(async (_sql: string, values?: unknown[]) => {
      const names = values?.[0] as string[];
      return {
        rows: [...names].sort().map(table_name => ({ table_name, present: !missing.includes(table_name) })),
        rowCount: names.length
      };
    })
  } as unknown as Pick<Pool, "query">;
}

describe("RINOVYX PostgreSQL schema readiness", () => {
  it("accepts a database with all identity, session, audit, rate-limit and seller tables", async () => {
    await expect(assertRinovyxSchemaReady(fakePool())).resolves.toBeUndefined();
  });

  it("fails closed and identifies missing required tables before the listener starts", async () => {
    await expect(assertRinovyxSchemaReady(fakePool([
      "web_sessions",
      "customer_follow_ups"
    ]))).rejects.toMatchObject({
      name: "RinovyxSchemaReadinessError",
      missingTables: ["customer_follow_ups", "web_sessions"]
    });
  });

  it("uses a parameterized table inventory rather than interpolating identifiers", async () => {
    const pool = fakePool();
    await assertRinovyxSchemaReady(pool);
    const query = vi.mocked(pool.query);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain("to_regclass");
    const requiredTables = query.mock.calls[0]?.[1]?.[0] as string[];
    expect(requiredTables).toContain("orders");
    expect(requiredTables).toContain("user_external_identities");
    expect(requiredTables).toContain("tenant_membership_audit_events");
    expect(requiredTables).not.toContain("session_refresh_reservations");
  });

  it("exposes a typed readiness error", () => {
    const error = new RinovyxSchemaReadinessError(["orders"]);
    expect(error).toBeInstanceOf(Error);
    expect(error.missingTables).toEqual(["orders"]);
    expect(error.message).toContain("orders");
  });
});
