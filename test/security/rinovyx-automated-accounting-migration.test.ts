import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/121_rinovyx_automated_double_entry_accounting.cjs");

describe("RINOVYX automated accounting migration 121", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("creates the financial worker with least-privilege attributes and refuses unknown existing roles", () => {
    const sql = sqlText();
    expect(sql).toContain("CREATE ROLE rinovyx_financial_worker NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION");
    expect(sql).toContain("IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker')");
    expect(sql).toContain("refusing to adopt unknown privileges");
    expect(sql).not.toContain("ALTER ROLE rinovyx_financial_worker");
  });

  it("grants the worker only its explicit settlement entry points", () => {
    const sql = sqlText();
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_release_financial_settlement_hold(text,uuid,text,text,text)");
    expect(sql).not.toContain("GRANT infinyx_app TO rinovyx_financial_worker");
  });
});
