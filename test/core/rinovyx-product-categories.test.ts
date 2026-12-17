import { describe, expect, it } from "vitest";
import {
  isRinovyxProductCategoryCode,
  RINOVYX_PRODUCT_CATEGORY_CODES
} from "../../src/core/rinovyx-product-categories.js";

describe("RINOVYX V1 pilot product categories", () => {
  it("exposes exactly the four founder-approved pilot categories", () => {
    expect(RINOVYX_PRODUCT_CATEGORY_CODES).toEqual([
      "home_kitchen",
      "bags_shoes",
      "apparel",
      "cosmetics_personal_care"
    ]);
  });

  it("accepts only approved V1 category codes for new product writes", () => {
    for (const code of RINOVYX_PRODUCT_CATEGORY_CODES) {
      expect(isRinovyxProductCategoryCode(code)).toBe(true);
    }

    for (const code of [
      "jewelry_accessories",
      "decor_handicrafts_art",
      "furniture_large_appliances",
      "toys_children",
      "books_stationery_cultural",
      "food_home_made",
      "tools_equipment_parts",
      "mobile_computer_electronics",
      "apparel_bags_shoes",
      "",
      null,
      undefined,
      42
    ]) {
      expect(isRinovyxProductCategoryCode(code)).toBe(false);
    }
  });
});
