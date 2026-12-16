/**
 * Canonical RINOVYX product categories shared by API validation and Core.
 * Keep this list aligned with the approved V1 seller catalogue taxonomy.
 */
export const RINOVYX_PRODUCT_CATEGORY_CODES = [
  "jewelry_accessories",
  "apparel",
  "bags_shoes",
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
] as const;

export type RinovyxProductCategoryCode =
  (typeof RINOVYX_PRODUCT_CATEGORY_CODES)[number];

const categoryCodeSet: ReadonlySet<string> = new Set(RINOVYX_PRODUCT_CATEGORY_CODES);

export function isRinovyxProductCategoryCode(
  value: unknown
): value is RinovyxProductCategoryCode {
  return typeof value === "string" && categoryCodeSet.has(value);
}
