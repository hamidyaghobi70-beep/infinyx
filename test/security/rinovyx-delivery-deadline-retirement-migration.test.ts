import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/132_rinovyx_retire_delivery_deadline_workflow.cjs");

describe("RINOVYX delivery deadline retirement migration 132", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\n");
  }

  it("revokes application execution of every legacy two-hour workflow entry point", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_record_delivery_notice(uuid, text)");
    expect(sql).toContain("rinovyx_submit_buyer_delivery_response(bytea, text, text)");
    expect(sql).toContain("rinovyx_auto_confirm_expired_delivery_windows(integer)");
    expect(sql).toContain("rinovyx_process_pending_commission_settlements(integer)");
    expect(sql).toContain("rinovyx_try_settle_commission(text, uuid)");
    expect(sql).toContain("DROP TRIGGER IF EXISTS rinovyx_delivery_commission_settlement");
    expect(sql).toContain("DROP FUNCTION public.rinovyx_settle_after_delivery_transition()");
    expect(sql).toContain("RETURN false;");
    expect(sql).toContain("RETURN 0;");
    expect(sql).toContain("rinovyx_financial_worker");
    expect(sql.match(/REVOKE ALL ON FUNCTION/g)).toHaveLength(5);
    expect(sql).toContain("FROM PUBLIC, infinyx_app, rinovyx_financial_worker");
  });

  it("fails closed if any expected legacy function is missing", () => {
    const sql = sqlText();
    expect(sql).toContain("to_regprocedure");
    expect(sql).toContain("refusing partial retirement");
  });

  it("preserves historical tables and evidence and cannot be rolled back", () => {
    const sql = sqlText();
    expect(sql).not.toMatch(/DROP TABLE|TRUNCATE|DELETE FROM|UPDATE public\.rinovyx_delivery_confirmation_events/iu);
    expect(sql).toContain("historical evidence is retained");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
