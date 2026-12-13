import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/085_rinovyx_secure_order_item_totals_validation.cjs");

describe("RINOVYX secure deferred order-total validation migration 085", () => {
  it("replaces the deferred validator with a least-privilege SECURITY DEFINER function", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.validate_order_item_totals()");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("FROM public.orders");
    expect(sql).toContain("FROM public.order_items");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.validate_order_item_totals() FROM PUBLIC, infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
