import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/194_rinovyx_private_product_image_store_quota.cjs");

describe("RINOVYX per-store product image quota migration 194", () => {
  it("raises the per-object database ceiling to the full 100 MiB store allowance", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("DROP CONSTRAINT rinovyx_private_product_image_size");
    expect(sql).toContain("byte_size BETWEEN 1 AND 104857600");
  });

  it("is forward-only so a rollback cannot strand assets above the former limit", () => {
    expect(() => migration.down()).toThrow("forward-only");
  });
});
