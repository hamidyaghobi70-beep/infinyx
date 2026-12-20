import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const migration = await readFile(
  new URL("../../migrations/113_rinovyx_buyer_paid_service_fee_policy.cjs", import.meta.url),
  "utf8"
);

describe("RINOVYX buyer-paid service fee policy migration", () => {
  const categories = [
    "jewelry_accessories", "apparel_bags_shoes", "decor_handicrafts_art",
    "cosmetics_personal_care", "home_kitchen", "furniture_large_appliances",
    "toys_children", "books_stationery_cultural", "food_home_made",
    "tools_equipment_parts", "mobile_computer_electronics"
  ];

  it("publishes the immutable V1 buyer-paid service fee policy at a flat 7%", () => {
    expect(migration).toContain("'rinovyx-service-fee-7-percent-v1'");
    expect(migration).toContain("'4c1b4ebd597573c7b6f6ede237a98e3c2d9cf98465ecd7a7f4afb25ef9f0b746'");
    for (const category of categories) {
      expect(migration).toContain(`('rinovyx-service-fee-7-percent-v1', '${category}', 700)`);
    }
    expect(migration.match(/'rinovyx-service-fee-7-percent-v1', '[a-z_]+', 700/g)).toHaveLength(categories.length);
    expect(migration).not.toMatch(/'rinovyx-service-fee-7-percent-v1', '[a-z_]+', (?!700)\d+/);
  });

  it("preserves historical policy rows and refuses rollback", () => {
    expect(migration).toContain("INSERT INTO public.rinovyx_commission_policy_versions");
    expect(migration).not.toMatch(/UPDATE public\.rinovyx_commission_policy_versions|DELETE FROM public\.rinovyx_commission_policy_versions/);
    expect(migration).toContain("must not be rolled back");
  });
});
