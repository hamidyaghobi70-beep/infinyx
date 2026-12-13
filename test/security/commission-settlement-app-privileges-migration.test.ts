import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/091_infinyx_commission_settlement_app_privileges.cjs");

describe("commission settlement app privilege migration 091", () => {
  it("grants only required tenant workflow operations and preserves append-only evidence", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("GRANT SELECT, INSERT, UPDATE ON public.rinovyx_daily_settlement_statements TO infinyx_app");
    expect(sql).toContain("GRANT SELECT, INSERT ON public.rinovyx_daily_settlement_items TO infinyx_app");
    expect(sql).toContain("GRANT SELECT, INSERT ON public.rinovyx_daily_settlement_adjustment_allocations TO infinyx_app");
    expect(sql).toContain("GRANT SELECT, UPDATE ON public.rinovyx_commission_adjustments TO infinyx_app");
    expect(sql).toContain("GRANT INSERT ON public.rinovyx_financial_ledger TO infinyx_app");
    expect(sql).toContain("GRANT SELECT, INSERT ON public.rinovyx_settlement_payment_submissions TO infinyx_app");
    expect(sql).toContain("REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
