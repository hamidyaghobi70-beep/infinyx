import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/104_rinovyx_seller_activity_evidence.cjs");

describe("RINOVYX seller activity evidence migration 104", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("creates an append-only event ledger with a strict action allowlist", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_seller_activity_events");
    expect(sql).toContain("action_code IN");
    expect(sql).toContain("'store.profile.updated'");
    expect(sql).toContain("'catalogue.product.created'");
    expect(sql).toContain("'order.fulfilled'");
    expect(sql).toContain("BEFORE UPDATE OR DELETE");
    expect(sql).toContain("RINOVYX seller activity evidence is append-only");
  });

  it("pins trigger search_path and revokes direct function execution", () => {
    const sql = sqlText();
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.reject_rinovyx_seller_activity_mutation() FROM PUBLIC, infinyx_app");
    expect(sql).toContain("REVOKE ALL ON TABLE public.rinovyx_seller_activity_events FROM PUBLIC");
    expect(sql).toContain("GRANT INSERT, SELECT ON public.rinovyx_seller_activity_events TO infinyx_app");
  });

  it("enforces tenant-scoped forced RLS", () => {
    const sql = sqlText();
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("current_setting('app.tenant_id', true)");
    expect(sql).toContain("WITH CHECK");
  });

  it("refuses rollback when evidence exists and removes the table and trigger function otherwise", () => {
    const statements: string[] = [];
    migration.down({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("Refusing to remove seller activity evidence");
    expect(sql).toContain("DROP TABLE public.rinovyx_seller_activity_events");
    expect(sql).toContain("DROP FUNCTION public.reject_rinovyx_seller_activity_mutation()");
  });
});
