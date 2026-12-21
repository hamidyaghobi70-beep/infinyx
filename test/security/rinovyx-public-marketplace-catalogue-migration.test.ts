import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/105_rinovyx_public_marketplace_catalogue.cjs");

describe("RINOVYX public marketplace catalogue migration 105", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("limits public results to published stores and active products with stock", () => {
    const sql = sqlText();
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("t.storefront_status = 'published'");
    expect(sql).toContain("p.availability_status = 'active'");
    expect(sql).toContain("p.archived_at IS NULL");
    expect(sql).toContain("p.stock_quantity IS NULL OR p.stock_quantity > 0");
  });

  it("returns only the public product and store projection with bounded pagination", () => {
    const sql = sqlText();
    expect(sql).toContain("'productId'");
    expect(sql).toContain("'storeSlug'");
    expect(sql).toContain("'storeName'");
    expect(sql).toContain("LIMIT requested_limit OFFSET requested_offset");
    expect(sql).toContain("requested_limit NOT BETWEEN 1 AND 48");
    expect(sql).toContain("requested_offset NOT BETWEEN 0 AND 1000000");
  });

  it("grants execution only to the application role and supports rollback", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_get_public_marketplace_catalogue(text, text, integer, integer) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_marketplace_catalogue(text, text, integer, integer) TO infinyx_app");
    const statements: string[] = [];
    migration.down({ sql: (statement: string) => statements.push(statement) });
    expect(statements.join("\\n")).toContain("DROP FUNCTION public.rinovyx_get_public_marketplace_catalogue(text, text, integer, integer)");
  });
});
