import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/147_rinovyx_v1_current_seller_terms_v2.cjs");

describe("RINOVYX current V1 seller terms policy migration 147", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("publishes a new immutable seller terms version without changing the flat 7% rates", () => {
    const sql = sqlText();
    expect(sql).toContain("'rinovyx-flat-7-percent-eight-categories-v2'");
    expect(sql).toContain("'49148a8e56977db9cfc4bfee7cb0b96b67281e5eae912160e14ec08e3f823a27'");
    const categories = [
      "apparel_bags_shoes", "jewelry_accessories", "home_kitchen_decor",
      "handicrafts_art", "beauty_personal_care", "food_grocery",
      "toys_children", "books_stationery"
    ];
    for (const category of categories) {
      expect(sql).toContain(`('rinovyx-flat-7-percent-eight-categories-v2', '${category}', 700)`);
    }
  });

  it("does not mutate the historical V1 seller terms", () => {
    const sql = sqlText();
    expect(sql).not.toContain("UPDATE public.rinovyx_commission_policy_versions");
    expect(sql).not.toContain("DELETE FROM public.rinovyx_commission_category_rates");
  });

  it("keeps the migration forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
