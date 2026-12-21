exports.shorthands = undefined;

/**
 * Publishes the founder-approved buyer-paid order-service fee policy.
 * Historical deposit policy V4 remains immutable for existing records.
 */
exports.up = pgm => {
  pgm.sql(`
    INSERT INTO public.rinovyx_commission_policy_versions
      (policy_version, title, terms_digest, effective_at)
    VALUES (
      'rinovyx-service-fee-7-percent-v1',
      'RINOVYX V1 buyer-paid 7 percent order-service fee',
      '4c1b4ebd597573c7b6f6ede237a98e3c2d9cf98465ecd7a7f4afb25ef9f0b746',
      '2026-12-20T08:00:00Z'
    );

    INSERT INTO public.rinovyx_commission_category_rates
      (policy_version, category_code, rate_bps)
    VALUES
      ('rinovyx-service-fee-7-percent-v1', 'jewelry_accessories', 700),
      ('rinovyx-service-fee-7-percent-v1', 'apparel_bags_shoes', 700),
      ('rinovyx-service-fee-7-percent-v1', 'decor_handicrafts_art', 700),
      ('rinovyx-service-fee-7-percent-v1', 'cosmetics_personal_care', 700),
      ('rinovyx-service-fee-7-percent-v1', 'home_kitchen', 700),
      ('rinovyx-service-fee-7-percent-v1', 'furniture_large_appliances', 700),
      ('rinovyx-service-fee-7-percent-v1', 'toys_children', 700),
      ('rinovyx-service-fee-7-percent-v1', 'books_stationery_cultural', 700),
      ('rinovyx-service-fee-7-percent-v1', 'food_home_made', 700),
      ('rinovyx-service-fee-7-percent-v1', 'tools_equipment_parts', 700),
      ('rinovyx-service-fee-7-percent-v1', 'mobile_computer_electronics', 700);
  `);
};

exports.down = () => {
  throw new Error("RINOVYX service-fee policy versions are immutable and must not be rolled back.");
};
