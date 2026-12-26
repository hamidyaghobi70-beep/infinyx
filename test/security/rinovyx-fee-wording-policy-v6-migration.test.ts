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
    expect(sql).toContain("'3c63df45725ebf01f55f609cc99c80d4478454533fc9de189a5cbbdce5e42273'");
    expect(sql).toContain("eight approved v1 categories");
  });

  it("extends the immutable category-rate guard only for the eight approved V1 categories", () => {
    const sql = migrationSql();
    expect(sql).toContain("create or replace function public.enforce_rinovyx_universal_commission_rate()");
    expect(sql).toContain("new.policy_version like 'rinovyx-flat-7-percent-universal-categories-%'");
    expect(sql).toContain("new.policy_version like 'rinovyx-flat-7-percent-eight-approved-categories-%'");
    expect(sql).toContain("new.category_code not in");
    for (const category of [
      "apparel_bags_shoes", "jewelry_accessories", "home_kitchen_decor", "handicrafts_art",
      "beauty_personal_care", "food_grocery", "toys_children", "books_stationery"
    ]) expect(sql).toContain("'" + category + "'");
    expect(sql).toContain("new.rate_bps is distinct from 700");
    expect(sql).toContain("approved category set");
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
