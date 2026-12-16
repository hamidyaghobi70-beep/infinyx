exports.shorthands = undefined;

/**
 * RINOVYX pilot commission policy v2.
 *
 * Adds 0.8 percentage points to every immutable v1 category rate and
 * distinguishes apparel from bags/shoes for new product classification.
 * Existing v1 policy evidence and order-item snapshots remain unchanged.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.rinovyx_commission_category_rates
      DROP CONSTRAINT rinovyx_commission_category_code_check;
    ALTER TABLE public.rinovyx_commission_category_rates
      ADD CONSTRAINT rinovyx_commission_category_code_check CHECK (category_code IN (
        'jewelry_accessories',
        'apparel',
        'bags_shoes',
        'apparel_bags_shoes',
        'decor_handicrafts_art',
        'cosmetics_personal_care',
        'home_kitchen',
        'furniture_large_appliances',
        'toys_children',
        'books_stationery_cultural',
        'food_home_made',
        'tools_equipment_parts',
        'mobile_computer_electronics'
      ));

    ALTER TABLE public.products
      DROP CONSTRAINT products_category_code_check;
    ALTER TABLE public.products
      ADD CONSTRAINT products_category_code_check CHECK (
        category_code IS NULL OR category_code IN (
          'jewelry_accessories',
          'apparel',
          'bags_shoes',
          'apparel_bags_shoes',
          'decor_handicrafts_art',
          'cosmetics_personal_care',
          'home_kitchen',
          'furniture_large_appliances',
          'toys_children',
          'books_stationery_cultural',
          'food_home_made',
          'tools_equipment_parts',
          'mobile_computer_electronics'
        )
      );

    ALTER TABLE public.order_items
      DROP CONSTRAINT order_items_commission_category_check;
    ALTER TABLE public.order_items
      ADD CONSTRAINT order_items_commission_category_check CHECK (
        category_code IS NULL OR category_code IN (
          'jewelry_accessories',
          'apparel',
          'bags_shoes',
          'apparel_bags_shoes',
          'decor_handicrafts_art',
          'cosmetics_personal_care',
          'home_kitchen',
          'furniture_large_appliances',
          'toys_children',
          'books_stationery_cultural',
          'food_home_made',
          'tools_equipment_parts',
          'mobile_computer_electronics'
        )
      );

    INSERT INTO public.rinovyx_commission_policy_versions
      (policy_version, title, terms_digest, effective_at)
    VALUES (
      'pilot-2026-12-v2',
      'RINOVYX ten-store pilot category commission schedule v2',
      '49a27cca2435acf4e04b3e8454f66555a24b4057f40b09806b79dd9928789812',
      '2026-12-12T00:00:00Z'
    );

    INSERT INTO public.rinovyx_commission_category_rates
      (policy_version, category_code, rate_bps)
    VALUES
      ('pilot-2026-12-v2', 'jewelry_accessories', 1080),
      ('pilot-2026-12-v2', 'apparel', 1080),
      ('pilot-2026-12-v2', 'bags_shoes', 1080),
      ('pilot-2026-12-v2', 'apparel_bags_shoes', 1080),
      ('pilot-2026-12-v2', 'decor_handicrafts_art', 1080),
      ('pilot-2026-12-v2', 'cosmetics_personal_care', 880),
      ('pilot-2026-12-v2', 'home_kitchen', 880),
      ('pilot-2026-12-v2', 'furniture_large_appliances', 680),
      ('pilot-2026-12-v2', 'toys_children', 880),
      ('pilot-2026-12-v2', 'books_stationery_cultural', 680),
      ('pilot-2026-12-v2', 'food_home_made', 480),
      ('pilot-2026-12-v2', 'tools_equipment_parts', 780),
      ('pilot-2026-12-v2', 'mobile_computer_electronics', 580);
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 056 is forward-only: rolling back would invalidate immutable commission-policy history and category snapshots. Use a separately reviewed forward corrective migration.'
  );
};
