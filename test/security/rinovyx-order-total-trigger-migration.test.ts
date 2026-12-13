import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/085_rinovyx_secure_order_item_totals_validation.cjs");

describe("RINOVYX deferred order-total validation migration 085", () => {
  it("validates exact order totals under a safe SECURITY DEFINER context", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.validate_order_item_totals()");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("FROM public.orders");
    expect(sql).toContain("FROM public.order_items");
    expect(sql).toContain("Order totals must equal the exact sum of its item snapshots");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.validate_order_item_totals() FROM PUBLIC, infinyx_app");
  });

  it("does not permit rollback to the invoker-scoped deferred trigger", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
