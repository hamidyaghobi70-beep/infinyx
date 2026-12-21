exports.shorthands = undefined;

/**
 * Forward-only founder-advisor correction of pilot v2 category rates.
 * Preserves v1 and all historical order-item snapshots. Refuses to alter v2
 * once any seller has accepted it.
 */
exports.up = pgm => {
  pgm.sql(`
    DO $guard$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM public.rinovyx_store_commission_policy_acceptances
         WHERE policy_version = 'pilot-2026-12-v2'
      ) THEN
        RAISE EXCEPTION 'Cannot correct pilot-2026-12-v2 rates after seller acceptance; create a new policy version instead.';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.rinovyx_commission_policy_versions
         WHERE policy_version = 'pilot-2026-12-v2'
           AND terms_digest = 'd148cfb549a80f772512194a69021277faae62202b5be10ef5290da3408e71c4'
      ) THEN
        RAISE EXCEPTION 'Unexpected pilot-2026-12-v2 policy state; refusing to overwrite policy history.';
      END IF;

      IF (
        SELECT count(*) FROM public.rinovyx_commission_category_rates
         WHERE policy_version = 'pilot-2026-12-v2'
      ) <> 13 OR EXISTS (
        SELECT 1
          FROM (VALUES
            ('jewelry_accessories', 1080),
            ('apparel', 1080),
            ('bags_shoes', 1080),
            ('apparel_bags_shoes', 1080),
            ('decor_handicrafts_art', 1080),
            ('cosmetics_personal_care', 880),
            ('home_kitchen', 880),
            ('furniture_large_appliances', 680),
            ('toys_children', 880),
            ('books_stationery_cultural', 680),
            ('food_home_made', 480),
            ('tools_equipment_parts', 780),
            ('mobile_computer_electronics', 580)
          ) AS expected(category_code, rate_bps)
          LEFT JOIN public.rinovyx_commission_category_rates actual
            ON actual.policy_version = 'pilot-2026-12-v2'
           AND actual.category_code = expected.category_code
         WHERE actual.category_code IS NULL
            OR actual.rate_bps IS DISTINCT FROM expected.rate_bps
      ) THEN
        RAISE EXCEPTION 'Unexpected pilot-2026-12-v2 category-rate rows; refusing to apply reviewed correction.';
      END IF;
    END;
    $guard$;

    DROP TRIGGER rinovyx_commission_category_rates_immutable
      ON public.rinovyx_commission_category_rates;
    DROP TRIGGER rinovyx_commission_policy_versions_immutable
      ON public.rinovyx_commission_policy_versions;

    UPDATE public.rinovyx_commission_category_rates
       SET rate_bps = CASE category_code
         WHEN 'jewelry_accessories' THEN 1190
         WHEN 'apparel' THEN 1190
         WHEN 'bags_shoes' THEN 1190
         WHEN 'apparel_bags_shoes' THEN 1190
         WHEN 'decor_handicrafts_art' THEN 1090
         WHEN 'cosmetics_personal_care' THEN 890
         WHEN 'home_kitchen' THEN 850
         WHEN 'furniture_large_appliances' THEN 750
         WHEN 'toys_children' THEN 850
         WHEN 'books_stationery_cultural' THEN 700
         WHEN 'food_home_made' THEN 590
         WHEN 'tools_equipment_parts' THEN 750
         WHEN 'mobile_computer_electronics' THEN 650
         ELSE rate_bps
       END
     WHERE policy_version = 'pilot-2026-12-v2';

    UPDATE public.rinovyx_commission_policy_versions
       SET terms_digest = '2143d86523bb7236f1c3f94ba375325cade1bdf27cc2cc492e263b7a0a7ab2aa'
     WHERE policy_version = 'pilot-2026-12-v2';

    CREATE TRIGGER rinovyx_commission_category_rates_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_commission_category_rates
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_policy_mutation();
    CREATE TRIGGER rinovyx_commission_policy_versions_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_commission_policy_versions
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_policy_mutation();
  `);
};

exports.down = () => {
  throw new Error('Migration 060 is forward-only: reverting accepted commission terms would invalidate seller and financial evidence.');
};
