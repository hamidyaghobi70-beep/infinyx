import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const migration = await readFile(
  new URL("../../migrations/114_rinovyx_eight_category_flat_7_percent_deposit_policy.cjs", import.meta.url),
  "utf8"
);

const categories = [
  "apparel_bags_shoes",
  "jewelry_accessories",
  "home_kitchen_decor",
  "handicrafts_art",
  "beauty_personal_care",
  "food_grocery",
  "toys_children",
  "books_stationery"
];

describe("RINOVYX eight-category flat 7% deposit policy migration", () => {
  it("publishes exactly eight V1 category rates at 700 basis points", () => {
    expect(migration).toContain("'rinovyx-flat-7-percent-eight-categories-v1'");
    expect(migration).toContain("'04a190e74c3faa4204def0c3f1e4dd7f888a8873470020d69a181047de257ec7'");
    for (const category of categories) {
      expect(migration).toContain(`('rinovyx-flat-7-percent-eight-categories-v1', '${category}', 700)`);
    }
    expect(migration.match(/'rinovyx-flat-7-percent-eight-categories-v1', '[a-z_]+', 700/g)).toHaveLength(8);
    expect(migration).not.toMatch(/'rinovyx-flat-7-percent-eight-categories-v1', '[a-z_]+', (?!700)\d+/);
  });

  it("maps supported legacy product categories without rewriting historical orders", () => {
    expect(migration).toContain("UPDATE public.products");
    for (const [legacy, canonical] of [
      ["apparel", "apparel_bags_shoes"],
      ["bags_shoes", "apparel_bags_shoes"],
      ["cosmetics_personal_care", "beauty_personal_care"],
      ["home_kitchen", "home_kitchen_decor"],
      ["food_home_made", "food_grocery"],
      ["books_stationery_cultural", "books_stationery"]
    ]) {
      expect(migration).toContain(`WHEN category_code = '${legacy}' THEN '${canonical}'`);
    }
    expect(migration).not.toContain("WHEN category_code = 'decor_handicrafts_art'");
    expect(migration).toContain("'decor_handicrafts_art'");
    expect(migration).toContain("'furniture_large_appliances'");
    expect(migration).toContain("'tools_equipment_parts'");
    expect(migration).toContain("'mobile_computer_electronics'");
    expect(migration).not.toMatch(/UPDATE public\\.order_items|DELETE FROM public\\.order_items/);
  });

  it("keeps historical policy and order-item category codes compatible", () => {
    expect(migration).toContain("ALTER TABLE public.order_items");
    expect(migration).toContain("'food_home_made'");
    expect(migration).toContain("'mobile_computer_electronics'");
    expect(migration).not.toMatch(/UPDATE public\.order_items|DELETE FROM public\.order_items/);
  });

  it("restricts public marketplace discovery to the eight approved V1 categories", () => {
    expect(migration).toContain("p.category_code = ANY(allowed_categories)");
    expect(migration).toContain("requested_category = ANY(allowed_categories)");
    for (const category of categories) expect(migration).toContain(`'${category}'`);
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_get_public_marketplace_catalogue");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_marketplace_catalogue");
  });

  it("does not rewrite historical policy versions and refuses rollback", () => {
    expect(migration).toContain("INSERT INTO public.rinovyx_commission_policy_versions");
    expect(migration).not.toMatch(/UPDATE public\.rinovyx_commission_policy_versions|DELETE FROM public\.rinovyx_commission_policy_versions/);
    expect(migration).toContain("forward-only");
  });
});
