import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/112_rinovyx_flat_7_percent_commission_policy.cjs", import.meta.url),
  "utf8"
);
const categories = [
  "jewelry_accessories",
  "apparel_bags_shoes",
  "decor_handicrafts_art",
  "cosmetics_personal_care",
  "home_kitchen",
  "furniture_large_appliances",
  "toys_children",
  "books_stationery_cultural",
  "food_home_made",
  "tools_equipment_parts",
  "mobile_computer_electronics"
];

describe("RINOVYX flat 7% commission policy migration", () => {
  it("sets every supported category to exactly 700 basis points", () => {
    for (const category of categories) {
      expect(migration).toContain(`('rinovyx-flat-7-percent-v1', '${category}', 700)`);
    }
    expect(migration.match(/'rinovyx-flat-7-percent-v1', '[a-z_]+', 700/g)).toHaveLength(categories.length);
    expect(migration).not.toMatch(/'rinovyx-flat-7-percent-v1', '[a-z_]+', (?!700)\d+/);
  });

  it("does not rewrite or delete historical policy versions", () => {
    expect(migration).toContain("INSERT INTO public.rinovyx_commission_policy_versions");
    expect(migration).not.toMatch(/UPDATE public\.rinovyx_commission_policy_versions|DELETE FROM public\.rinovyx_commission_policy_versions/);
    expect(migration).toContain("RINOVYX commission policy versions are immutable");
  });
});
