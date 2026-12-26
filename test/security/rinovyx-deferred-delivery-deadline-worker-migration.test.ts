import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/198_rinovyx_restrict_deferred_delivery_deadline_worker.cjs");

describe("RINOVYX deferred delivery-deadline worker privilege migration 198", () => {
  function migrationSql(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\n");
  }

  it("fails closed when the expected worker function is missing", () => {
    const sql = migrationSql();
    expect(sql).toContain(
      "to_regprocedure('public.rinovyx_auto_confirm_expired_delivery_windows(integer)') IS NULL"
    );
    expect(sql).toContain(
      "Expected two-hour delivery-deadline worker function is missing"
    );
  });

  it("revokes PUBLIC and any explicit application/runtime execution grants", () => {
    const sql = migrationSql();
    const publicRevoke = sql.indexOf(
      "REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)\n    FROM PUBLIC"
    );
    const appRevoke = sql.indexOf(
      "FROM infinyx_app"
    );
    const runtimeRevoke = sql.indexOf(
      "FROM rinovyx_runtime"
    );

    expect(publicRevoke).toBeGreaterThanOrEqual(0);
    expect(appRevoke).toBeGreaterThan(publicRevoke);
    expect(runtimeRevoke).toBeGreaterThan(appRevoke);
    expect(sql).toContain("rolname = 'infinyx_app'");
    expect(sql).toContain("rolname = 'rinovyx_runtime'");
    expect(sql).not.toContain("GRANT EXECUTE");
  });

  it("is forward-only so the deferred cross-tenant worker cannot be re-enabled by rollback", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(
      /forward-only: the deferred cross-tenant deadline worker must remain unavailable/
    );
  });
});
