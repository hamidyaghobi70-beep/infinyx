exports.shorthands = undefined;

/**
 * Publishes the same founder-approved 7% V1 money flow with clearer
 * customer/seller terminology: "کارمزد رینوویکس". Previous versions
 * and acceptance records remain immutable; sellers must accept the new version.
 */
exports.up = pgm => pgm.sql(`
  CREATE OR REPLACE FUNCTION public.enforce_rinovyx_universal_commission_rate()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF NEW.rate_bps IS DISTINCT FROM 700
       OR NOT (
         NEW.policy_version LIKE 'rinovyx-flat-7-percent-universal-categories-%'
         OR (
           NEW.policy_version LIKE 'rinovyx-flat-7-percent-eight-approved-categories-%'
           AND NEW.category_code IN (
             'apparel_bags_shoes',
             'jewelry_accessories',
             'home_kitchen_decor',
             'handicrafts_art',
             'beauty_personal_care',
             'food_grocery',
             'toys_children',
             'books_stationery'
           )
         )
       ) THEN
      RAISE EXCEPTION 'Every newly published RINOVYX category commission rate must use an approved seven-percent policy family and approved category set'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;
  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-flat-7-percent-eight-approved-categories-v7',
    'RINOVYX V1 fixed 7 percent fee — eight approved V1 categories; seller-controlled delivery',
    'd8254d16ea1ce76fc6bbb493a63d1887b9ca3bd002373e85d3f036ddbac36fb0',
    clock_timestamp()
  );

  INSERT INTO public.rinovyx_commission_category_rates
    (policy_version, category_code, rate_bps)
  VALUES
    ('rinovyx-flat-7-percent-eight-approved-categories-v7', 'apparel_bags_shoes', 700),
    ('rinovyx-flat-7-percent-eight-approved-categories-v7', 'jewelry_accessories', 700),
    ('rinovyx-flat-7-percent-eight-approved-categories-v7', 'home_kitchen_decor', 700),
    ('rinovyx-flat-7-percent-eight-approved-categories-v7', 'handicrafts_art', 700),
    ('rinovyx-flat-7-percent-eight-approved-categories-v7', 'beauty_personal_care', 700),
    ('rinovyx-flat-7-percent-eight-approved-categories-v7', 'food_grocery', 700),
    ('rinovyx-flat-7-percent-eight-approved-categories-v7', 'toys_children', 700),
    ('rinovyx-flat-7-percent-eight-approved-categories-v7', 'books_stationery', 700);
`);

exports.down = () => {
  throw new Error('Migration 202 is forward-only: policy acceptance history must remain immutable.');
};
