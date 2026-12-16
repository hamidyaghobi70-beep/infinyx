import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/094_rinovyx_private_product_image_cleanup_outbox.cjs");

describe("RINOVYX private product image cleanup outbox migration 094", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("keeps cleanup intents independent of product deletion and validates object keys", () => {
    const sql = sqlText();
    expect(sql).toContain("CREATE TABLE public.rinovyx_private_product_image_cleanup");
    expect(sql).toContain("object_key varchar(256) NOT NULL UNIQUE");
    expect(sql).toContain("CHECK (object_key ~ '^product-images/");
    expect(sql).not.toContain("REFERENCES public.products");
  });

  it("supports delayed upload intents, bounded retry state and recoverable leases", () => {
    const sql = sqlText();
    expect(sql).toContain("status IN ('uploading', 'pending_delete')");
    expect(sql).toContain("attempts BETWEEN 0 AND 1000000");
    expect(sql).toContain("(lease_token IS NULL) = (lease_until IS NULL)");
    expect(sql).toContain("available_at timestamptz NOT NULL");
  });

  it("enforces tenant RLS and grants no public access", () => {
    const sql = sqlText();
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("current_setting('app.tenant_id', true)");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_private_product_image_cleanup FROM PUBLIC");
    expect(sql).toContain("TO infinyx_app");
  });
});
