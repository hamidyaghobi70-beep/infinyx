import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/195_rinovyx_private_product_image_store_quota_guard.cjs");

describe("RINOVYX per-store product image quota guard migration 195", () => {
  it("serializes writes and enforces the aggregate tenant allowance in the database", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("hashtextextended(NEW.tenant_id, 0)");
    expect(sql).toContain("SUM(image.byte_size)");
    expect(sql).toContain("image.product_id <> NEW.product_id");
    expect(sql).toContain("image.asset_id <> OLD.asset_id");
    expect(sql).toContain("used_bytes + NEW.byte_size > 104857600");
    expect(sql).toContain("ERRCODE = '23514'");
    expect(sql).toContain("BEFORE INSERT OR UPDATE OF tenant_id, product_id, byte_size");
  });

  it("does not allow rollback to remove the tenant quota guard", () => {
    expect(() => migration.down()).toThrow("forward-only");
  });
});
