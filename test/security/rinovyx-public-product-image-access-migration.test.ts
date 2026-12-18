import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/103_rinovyx_public_product_image_access.cjs");

describe("RINOVYX public product image access migration 103", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("uses a narrow SECURITY DEFINER lookup that returns only currently public products", () => {
    const sql = sqlText();
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("store.storefront_status = 'published'");
    expect(sql).toContain("product.archived_at IS NULL");
    expect(sql).toContain("product.availability_status IN ('active', 'out_of_stock')");
    expect(sql).toContain("rinovyx_private_product_images");
    expect(sql).toContain("RETURNS TABLE");
  });

  it("grants the lookup only to the application role, not PUBLIC", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_get_public_product_image(text, uuid) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_product_image(text, uuid) TO infinyx_app");
  });

  it("removes the public lookup on rollback", () => {
    const statements: string[] = [];
    migration.down({ sql: (statement: string) => statements.push(statement) });
    expect(statements.join("\\n")).toContain("DROP FUNCTION public.rinovyx_get_public_product_image(text, uuid)");
  });
});
