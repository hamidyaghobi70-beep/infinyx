exports.shorthands = undefined;

/**
 * Publishes the same founder-approved 7% V1 money flow with clearer
 * customer/seller terminology: "کارمزد رینوویکس". Previous versions
 * and acceptance records remain immutable; sellers must accept v6.
 */
exports.up = pgm => pgm.sql(`
  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-flat-7-percent-universal-categories-v6',
    'RINOVYX V1 fixed 7 percent fee — eight approved V1 categories; seller-controlled delivery',
    '4a649ffe8b23accc533c283a2ee8bb95e1df1779af4d5b3092886d2d72dc4b5e',
    clock_timestamp()
  );

  INSERT INTO public.rinovyx_commission_category_rates
    (policy_version, category_code, rate_bps)
  VALUES
    ('rinovyx-flat-7-percent-universal-categories-v6', 'apparel_bags_shoes', 700),
    ('rinovyx-flat-7-percent-universal-categories-v6', 'jewelry_accessories', 700),
    ('rinovyx-flat-7-percent-universal-categories-v6', 'home_kitchen_decor', 700),
    ('rinovyx-flat-7-percent-universal-categories-v6', 'handicrafts_art', 700),
    ('rinovyx-flat-7-percent-universal-categories-v6', 'beauty_personal_care', 700),
    ('rinovyx-flat-7-percent-universal-categories-v6', 'food_grocery', 700),
    ('rinovyx-flat-7-percent-universal-categories-v6', 'toys_children', 700),
    ('rinovyx-flat-7-percent-universal-categories-v6', 'books_stationery', 700);
`);

exports.down = () => {
  throw new Error('Migration 202 is forward-only: policy acceptance history must remain immutable.');
};
