/**
 * Canonical RINOVYX V1 product categories for the 10-store pilot.
 * Keep this allow-list aligned with seller UI labels and API validation.
 * Historical category values may remain readable for existing records, but
 * new V1 product writes are restricted to these four approved categories.
 */
export const RINOVYX_PRODUCT_CATEGORY_CODES = [
  "home_kitchen",
  "bags_shoes",
  "apparel",
  "cosmetics_personal_care"
] as const;

export type RinovyxProductCategoryCode =
  (typeof RINOVYX_PRODUCT_CATEGORY_CODES)[number];

const categoryCodeSet: ReadonlySet<string> = new Set(RINOVYX_PRODUCT_CATEGORY_CODES);

export function isRinovyxProductCategoryCode(
  value: unknown
): value is RinovyxProductCategoryCode {
  return typeof value === "string" && categoryCodeSet.has(value);
}
