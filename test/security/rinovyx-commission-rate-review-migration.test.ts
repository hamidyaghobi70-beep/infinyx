import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/060_rinovyx_commission_rate_review_correction.cjs");

describe("RINOVYX commission rate review migration 060", () => {
  it("is a forward-only migration with an acceptance guard and expected prior digest", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");

    expect(sql).toContain("Cannot correct pilot-2026-12-v2 rates after seller acceptance");
    expect(sql).toContain("d148cfb549a80f772512194a69021277faae62202b5be10ef5290da3408e71c4");
    expect(sql).toContain("Unexpected pilot-2026-12-v2 category-rate rows");
    expect(sql).toContain("SELECT count(*) FROM public.rinovyx_commission_category_rates");
    expect(sql).toContain("actual.rate_bps IS DISTINCT FROM expected.rate_bps");
    expect(sql).toContain("('food_home_made', 480)");
    expect(sql).toContain("DROP TRIGGER rinovyx_commission_category_rates_immutable");
    expect(sql).toContain("DROP TRIGGER rinovyx_commission_policy_versions_immutable");
    expect(sql).toContain("CREATE TRIGGER rinovyx_commission_category_rates_immutable");
    expect(sql).toContain("CREATE TRIGGER rinovyx_commission_policy_versions_immutable");
    expect(sql).toContain("2143d86523bb7236f1c3f94ba375325cade1bdf27cc2cc492e263b7a0a7ab2aa");

    expect(() => migration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/forward-only/);
  });

  it("writes the exact reviewed v2 rates in basis points", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");

    const rates: Array<[string, number]> = [
      ["jewelry_accessories", 1190],
      ["apparel", 1190],
      ["bags_shoes", 1190],
      ["apparel_bags_shoes", 1190],
      ["decor_handicrafts_art", 1090],
      ["cosmetics_personal_care", 890],
      ["home_kitchen", 850],
      ["furniture_large_appliances", 750],
      ["toys_children", 850],
      ["books_stationery_cultural", 700],
      ["food_home_made", 590],
      ["tools_equipment_parts", 750],
      ["mobile_computer_electronics", 650]
    ];

    for (const [category, rate] of rates) {
      expect(sql).toContain("WHEN '" + category + "' THEN " + rate);
    }
    expect(sql).toContain("WHERE policy_version = 'pilot-2026-12-v2'");
    expect(sql).toContain("SET terms_digest = '2143d86523bb7236f1c3f94ba375325cade1bdf27cc2cc492e263b7a0a7ab2aa'");
  });
});
