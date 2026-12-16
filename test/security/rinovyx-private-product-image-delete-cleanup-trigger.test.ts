import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/097_rinovyx_private_product_image_delete_cleanup_trigger.cjs");

describe("RINOVYX private product image delete cleanup migration 097", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("enqueues image objects after metadata deletion, including product cascades", () => {
    const sql = sqlText();
    expect(sql).toContain("AFTER DELETE ON public.rinovyx_private_product_images");
    expect(sql).toContain("EXECUTE FUNCTION public.rinovyx_enqueue_private_product_image_cleanup()");
    expect(sql).toContain("OLD.tenant_id");
    expect(sql).toContain("OLD.object_key");
    expect(sql).toContain("'pending_delete'");
    expect(sql).toContain("ON CONFLICT (object_key) DO NOTHING");
    expect(sql).not.toContain("SECURITY DEFINER");
  });

  it("keeps the trigger insert tenant-scoped and limits function execution", () => {
    const sql = sqlText();
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_enqueue_private_product_image_cleanup() FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_enqueue_private_product_image_cleanup() TO infinyx_app");
  });
});