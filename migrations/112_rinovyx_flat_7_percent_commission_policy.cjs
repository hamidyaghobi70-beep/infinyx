exports.shorthands = undefined;

/**
 * Publishes the immutable flat 7% commission schedule for new seller
 * acceptances. Historical policy versions and order snapshots remain intact.
 */
exports.up = pgm => {
  pgm.sql(`
    INSERT INTO public.rinovyx_commission_policy_versions
      (policy_version, title, terms_digest, effective_at)
    VALUES (
      'rinovyx-flat-7-percent-v1',
      'RINOVYX V1 flat 7 percent commission and deposit policy',
      'd3721f1a85762b9dff8a14e7991d0f5d36b12b6a3b32710e6a9ea8584e297634',
      '2026-12-20T00:00:00Z'
    );

    INSERT INTO public.rinovyx_commission_category_rates
      (policy_version, category_code, rate_bps)
    VALUES
      ('rinovyx-flat-7-percent-v1', 'jewelry_accessories', 700),
      ('rinovyx-flat-7-percent-v1', 'apparel_bags_shoes', 700),
      ('rinovyx-flat-7-percent-v1', 'decor_handicrafts_art', 700),
      ('rinovyx-flat-7-percent-v1', 'cosmetics_personal_care', 700),
      ('rinovyx-flat-7-percent-v1', 'home_kitchen', 700),
      ('rinovyx-flat-7-percent-v1', 'furniture_large_appliances', 700),
      ('rinovyx-flat-7-percent-v1', 'toys_children', 700),
      ('rinovyx-flat-7-percent-v1', 'books_stationery_cultural', 700),
      ('rinovyx-flat-7-percent-v1', 'food_home_made', 700),
      ('rinovyx-flat-7-percent-v1', 'tools_equipment_parts', 700),
      ('rinovyx-flat-7-percent-v1', 'mobile_computer_electronics', 700);
  `);
};

exports.down = pgm => {
  pgm.sql(`
    DELETE FROM public.rinovyx_commission_category_rates
     WHERE policy_version = 'rinovyx-flat-7-percent-v1';
    DELETE FROM public.rinovyx_commission_policy_versions
     WHERE policy_version = 'rinovyx-flat-7-percent-v1';
  `);
};
