import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/196_rinovyx_product_image_quota_cleanup_reason.cjs");

describe("RINOVYX quota cleanup reason migration 196", () => {
  it("adds a dedicated cleanup reason and permits it only through the app enqueue function", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("'store_quota_exceeded'");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.rinovyx_enqueue_product_image_cleanup");
    expect(sql).toContain("p_reason_code NOT IN");
    expect(sql).toContain("GRANT infinyx_product_image_cleanup_executor TO CURRENT_USER");
    expect(sql).toContain("GRANT CREATE ON SCHEMA public TO infinyx_product_image_cleanup_executor");
    expect(sql).toContain("REVOKE CREATE ON SCHEMA public FROM infinyx_product_image_cleanup_executor");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_product_image_cleanup_executor");
  });

  it("is forward-only", () => {
    expect(() => migration.down()).toThrow("forward-only");
  });
});
