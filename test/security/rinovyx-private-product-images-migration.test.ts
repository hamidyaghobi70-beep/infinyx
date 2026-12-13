import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/090_rinovyx_private_product_images.cjs");

describe("RINOVYX private product image migration 090", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("binds every image to an existing product in the same tenant", () => {
    const sql = sqlText();
    expect(sql).toContain("FOREIGN KEY (tenant_id, product_id)");
    expect(sql).toContain("REFERENCES public.products(tenant_id, product_id)");
    expect(sql).toContain("UNIQUE (tenant_id, product_id)");
  });

  it("enforces private image types, a five-megabyte ceiling and SHA-256 metadata", () => {
    const sql = sqlText();
    expect(sql).toContain("content_type IN ('image/jpeg', 'image/png', 'image/webp')");
    expect(sql).toContain("byte_size BETWEEN 1 AND 5242880");
    expect(sql).toContain("octet_length(sha256) = 32");
    expect(sql).toContain("object_key ~ '^product-images/");
  });

  it("forces tenant RLS and grants no public table access", () => {
    const sql = sqlText();
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("current_setting('app.tenant_id', true)");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_private_product_images FROM PUBLIC");
    expect(sql).toContain("TO infinyx_app");
  });
});
