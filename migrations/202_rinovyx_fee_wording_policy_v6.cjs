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
