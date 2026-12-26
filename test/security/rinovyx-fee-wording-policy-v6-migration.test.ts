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
    expect(sql).toContain("'rinovyx-flat-7-percent-universal-categories-v6'");
    expect(sql).toContain("'fd47d1196b0d9240e67aee1e6127eb7d3cc7ece435484ddd744257973519fb58'");
  });

  it("seeds all eight categories at exactly 700 basis points", () => {
    const sql = migrationSql();
    expect(sql.match(/'rinovyx-flat-7-percent-universal-categories-v6', '[a-z_]+', 700/g)).toHaveLength(8);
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
