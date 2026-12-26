import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/197_rinovyx_private_product_image_file_limit.cjs");

describe("RINOVYX per-file image limit migration 197", () => {
  it("preflights existing assets and constrains each image to 10 MiB", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("byte_size > 10485760");
    expect(sql).toContain("Existing product image exceeds the new 10 MiB per-file limit");
    expect(sql).toContain("CHECK (byte_size BETWEEN 1 AND 10485760)");
    expect(sql).toContain("rinovyx_private_product_image_file_size");
  });

  it("keeps the migration forward-only", () => {
    expect(() => migration.down()).toThrow("forward-only");
  });
});
