import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/204_rinovyx_retire_two_hour_delivery_confirmation.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n");
}

describe("RINOVYX migration 204 — retire legacy two-hour delivery confirmation", () => {
  it("revokes application execution of all legacy delivery deadline entry points", () => {
    const sql = migrationSql();
    expect(sql).toContain("to_regprocedure('public.rinovyx_record_delivery_notice(uuid,text)')");
    expect(sql).toContain("to_regprocedure('public.rinovyx_submit_buyer_delivery_response(bytea,text,text)')");
    expect(sql).toContain("to_regprocedure('public.rinovyx_auto_confirm_expired_delivery_windows(integer)')");
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.rinovyx_record_delivery_notice\(uuid,text\)\s+FROM PUBLIC, infinyx_app/);
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.rinovyx_submit_buyer_delivery_response\(bytea,text,text\)\s+FROM PUBLIC, infinyx_app/);
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.rinovyx_auto_confirm_expired_delivery_windows\(integer\)\s+FROM PUBLIC, infinyx_app/);
  });

  it("preserves historical workflow data and records the retirement reason", () => {
    const sql = migrationSql();
    expect(sql).toContain("Legacy V1 delivery notice retired by migration 204");
    expect(sql).toContain("Legacy V1 two-hour buyer delivery response retired by migration 204");
    expect(sql).toContain("Legacy V1 two-hour auto-confirm worker retired by migration 204");
    expect(sql).not.toMatch(/DROP TABLE|DELETE FROM public\.rinovyx_delivery_confirmation/iu);
  });

  it("is forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/u);
  });
});
