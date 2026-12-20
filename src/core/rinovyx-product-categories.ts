/**
 * Canonical RINOVYX V1 product categories for the 10-store pilot.
 * Keep this allow-list aligned with seller UI labels, public marketplace
 * projection and the versioned flat 7% commission policy. Migration 114 maps
 * supported legacy product codes to these canonical codes; order snapshots
 * intentionally retain their historical category values.
 */
export const RINOVYX_PRODUCT_CATEGORY_CODES = [
  "apparel_bags_shoes",
  "jewelry_accessories",
  "home_kitchen_decor",
  "handicrafts_art",
  "beauty_personal_care",
  "food_grocery",
  "toys_children",
  "books_stationery"
] as const;

export type RinovyxProductCategoryCode =
  (typeof RINOVYX_PRODUCT_CATEGORY_CODES)[number];

const categoryCodeSet: ReadonlySet<string> = new Set(RINOVYX_PRODUCT_CATEGORY_CODES);

export function isRinovyxProductCategoryCode(
  value: unknown
): value is RinovyxProductCategoryCode {
  return typeof value === "string" && categoryCodeSet.has(value);
}
