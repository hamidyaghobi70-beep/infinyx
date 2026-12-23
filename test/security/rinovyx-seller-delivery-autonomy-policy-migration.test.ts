import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/161_rinovyx_seller_delivery_autonomy_policy_v5.cjs");

describe("RINOVYX seller delivery autonomy policy migration 161", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("publishes the corrected v5 policy digest and preserves the universal 7% rate", () => {
    const sql = sqlText();
    expect(sql).toContain("'rinovyx-flat-7-percent-universal-categories-v5'");
    expect(sql).toContain("'9938d49e76f5c958537db468045ecbef243aa25af142b972f39cc76e94e1494f'");
    for (const category of [
      "apparel_bags_shoes", "jewelry_accessories", "home_kitchen_decor", "handicrafts_art",
      "beauty_personal_care", "food_grocery", "toys_children", "books_stationery"
    ]) expect(sql).toContain(`('rinovyx-flat-7-percent-universal-categories-v5', '${category}', 700)`);
    expect(sql).not.toContain("72-hour");
  });

  it("does not mutate previous policy versions, rates or acceptance history", () => {
    const sql = sqlText();
    expect(sql).not.toContain("UPDATE public.rinovyx_commission_policy_versions");
    expect(sql).not.toContain("DELETE FROM public.rinovyx_commission_category_rates");
    expect(sql).not.toContain("DELETE FROM public.rinovyx_store_commission_policy_acceptances");
  });

  it("is forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
