import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/157_rinovyx_immediate_platform_revenue_policy_v4.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\\n").replace(/\\s+/gu, " ").toLowerCase();
}

describe("RINOVYX current immediate platform revenue policy migration 157", () => {
  it("publishes the v4 policy with the exact current terms digest", () => {
    const sql = migrationSql();
    expect(sql).toContain("'rinovyx-flat-7-percent-universal-categories-v4'");
    expect(sql).toContain("'94bdc8d191b3180ef88c6807a3cd5350c07e3838dc97a9aeff7fb1cc33460a53'");
  });

  it("seeds all eight current categories at exactly 700 basis points", () => {
    const sql = migrationSql();
    expect(sql.match(/'rinovyx-flat-7-percent-universal-categories-v4', '[a-z_]+', 700/g)).toHaveLength(8);
  });

  it("does not mutate or delete historical policy versions and is forward-only", () => {
    const sql = migrationSql();
    expect(sql).not.toContain("update public.rinovyx_commission_policy_versions");
    expect(sql).not.toContain("delete from public.rinovyx_commission_policy_versions");
    expect(sql).not.toContain("delete from public.rinovyx_commission_category_rates");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
