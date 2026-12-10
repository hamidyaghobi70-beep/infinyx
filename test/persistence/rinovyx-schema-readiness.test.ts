import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import {
  assertRinovyxSchemaReady,
  RinovyxSchemaReadinessError
} from "../../src/persistence/rinovyx-schema-readiness.js";

function fakePool(
  missingTables: readonly string[] = [],
  missingFunctions: readonly string[] = [],
  missingRoles: readonly string[] = []
): Pick<Pool, "query"> {
  return {
    query: vi.fn(async (sql: string, values?: unknown[]) => {
      const names = values?.[0] as string[];
      if (sql.includes("to_regprocedure")) {
        return {
          rows: [...names].sort().map(function_signature => ({
            function_signature, present: !missingFunctions.includes(function_signature)
          })),
          rowCount: names.length
        };
      }
      if (sql.includes("pg_catalog.pg_roles")) {
        return {
          rows: [...names].sort().map(role_name => ({
            role_name, present: !missingRoles.includes(role_name)
          })),
          rowCount: names.length
        };
      }
      return {
        rows: [...names].sort().map(table_name => ({ table_name, present: !missingTables.includes(table_name) })),
        rowCount: names.length
      };
    })
  } as unknown as Pick<Pool, "query">;
}

describe("RINOVYX PostgreSQL schema readiness", () => {
  it("accepts a database with the complete table, function and executor-role inventory", async () => {
    await expect(assertRinovyxSchemaReady(fakePool())).resolves.toBeUndefined();
  });

  it("fails closed and identifies missing required tables before the listener starts", async () => {
    await expect(assertRinovyxSchemaReady(fakePool([
      "web_sessions",
      "platform_staff_role_assignments"
    ]))).rejects.toMatchObject({
      name: "RinovyxSchemaReadinessError",
      missingTables: ["platform_staff_role_assignments", "web_sessions"]
    });
  });

  it("fails closed when MFA-gated buyer receipt functions or restricted roles are missing", async () => {
    await expect(assertRinovyxSchemaReady(fakePool([], [
      "public.platform_review_buyer_payment_receipt(uuid,uuid,text,text,uuid,text,text)"
    ], ["infinyx_rinovyx_buyer_executor"]))).rejects.toMatchObject({
      missingFunctions: ["public.platform_review_buyer_payment_receipt(uuid,uuid,text,text,uuid,text,text)"],
      missingRoles: ["infinyx_rinovyx_buyer_executor"]
    });
  });

  it("uses parameterized inventories rather than interpolating database identifiers", async () => {
    const pool = fakePool();
    await assertRinovyxSchemaReady(pool);
    const query = vi.mocked(pool.query);
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[0]?.[0]).toContain("to_regclass");
    expect(query.mock.calls[1]?.[0]).toContain("to_regprocedure");
    expect(query.mock.calls[2]?.[0]).toContain("pg_catalog.pg_roles");
    const requiredTables = query.mock.calls[0]?.[1]?.[0] as string[];
    expect(requiredTables).toContain("orders");
    expect(requiredTables).toContain("platform_staff_accounts");
    expect(requiredTables).toContain("platform_finance_mfa_signing_keys");
    expect(requiredTables).toContain("platform_finance_mfa_assertion_uses");
    expect(requiredTables).toContain("rinovyx_merchant_service_suspensions");
    expect(requiredTables).not.toContain("session_refresh_reservations");
    const requiredRoles = query.mock.calls[2]?.[1]?.[0] as string[];
    expect(requiredRoles).toContain("infinyx_platform_finance_executor");
    expect(requiredRoles).toContain("infinyx_platform_finance_api");
  });

  it("exposes a typed readiness error", () => {
    const error = new RinovyxSchemaReadinessError(["orders"]);
    expect(error).toBeInstanceOf(Error);
    expect(error.missingTables).toEqual(["orders"]);
    expect(error.missingFunctions).toEqual([]);
    expect(error.missingRoles).toEqual([]);
    expect(error.message).toContain("orders");
  });
});
