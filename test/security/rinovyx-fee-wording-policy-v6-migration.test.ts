import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/202_rinovyx_fee_wording_policy_v6.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\\n").replace(/\\s+/gu, " ").toLowerCase();
}

describe("RINOVYX fee wording policy migration 202", () => {
  it("publishes the v6 policy with the exact terms digest", () => {
    const sql = migrationSql();
    expect(sql).toContain("'rinovyx-flat-7-percent-eight-approved-categories-v7'");
    expect(sql).toContain("'d8254d16ea1ce76fc6bbb493a63d1887b9ca3bd002373e85d3f036ddbac36fb0'");
    expect(sql).toContain("eight approved v1 categories");
  });

  it("seeds all eight categories at exactly 700 basis points", () => {
    const sql = migrationSql();
    expect(sql.match(/'rinovyx-flat-7-percent-eight-approved-categories-v7', '[a-z_]+', 700/g)).toHaveLength(8);
  });

  it("preserves previous policy and acceptance history and is forward-only", () => {
    const sql = migrationSql();
    expect(sql).not.toContain("update public.rinovyx_commission_policy_versions");
    expect(sql).not.toContain("delete from public.rinovyx_commission_policy_versions");
    expect(sql).not.toContain("delete from public.rinovyx_commission_category_rates");
    expect(sql).not.toContain("delete from public.rinovyx_store_commission_policy_acceptances");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
