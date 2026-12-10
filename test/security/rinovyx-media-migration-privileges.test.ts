import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

const productImagesMigration = require("../../migrations/048_rinovyx_product_images.cjs");
const buyerReceiptMigration = require("../../migrations/049_rinovyx_buyer_receipt_upload.cjs");

function migrationSql(migration: { up: (pgm: { sql: (statement: string) => void }) => void }): string {
  const statements: string[] = [];
  migration.up({ sql: statement => statements.push(statement) });
  return statements.join("\n");
}

describe("RINOVYX media and receipt migration trust boundaries", () => {
  it("does not let the ordinary app role attest product-image scan results", () => {
    const sql = migrationSql(productImagesMigration);
    expect(sql).toContain("NOBYPASSRLS");
    expect(sql).toContain("REVOKE ALL ON FUNCTION rinovyx_transition_product_image_scan(text, uuid, varchar) FROM infinyx_app");
    expect(sql).not.toMatch(/GRANT EXECUTE ON FUNCTION rinovyx_transition_product_image_scan\([^;]+ TO infinyx_app/i);
    expect(sql).toContain("scan_status = 'quarantined'");
  });

  it("does not let the ordinary app role create receipts marked clean without an independent verifier", () => {
    const sql = migrationSql(buyerReceiptMigration);
    expect(sql).toContain("NOBYPASSRLS");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_buyer_record_clean_receipt(bytea,uuid,varchar,char,varchar,bigint,uuid) FROM infinyx_app");
    expect(sql).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.rinovyx_buyer_record_clean_receipt\([^;]+ TO infinyx_app/i);
    expect(sql).toContain("'scan_clean'");
  });
});
