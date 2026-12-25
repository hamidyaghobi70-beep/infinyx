exports.shorthands = undefined;

/**
 * Publishes the current V1 seller policy: immediate platform revenue
 * recognition on verified receipt, with delivery/timeout remaining operational.
 * Prior policy versions and their acceptance records remain immutable history.
 */
exports.up = pgm => pgm.sql(`
  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-flat-7-percent-universal-categories-v4',
    'RINOVYX V1 immediate 7 percent platform revenue — current and future categories',
    '94bdc8d191b3180ef88c6807a3cd5350c07e3838dc97a9aeff7fb1cc33460a53',
    clock_timestamp()
  );

  INSERT INTO public.rinovyx_commission_category_rates
    (policy_version, category_code, rate_bps)
  VALUES
    ('rinovyx-flat-7-percent-universal-categories-v4', 'apparel_bags_shoes', 700),
    ('rinovyx-flat-7-percent-universal-categories-v4', 'jewelry_accessories', 700),
    ('rinovyx-flat-7-percent-universal-categories-v4', 'home_kitchen_decor', 700),
    ('rinovyx-flat-7-percent-universal-categories-v4', 'handicrafts_art', 700),
    ('rinovyx-flat-7-percent-universal-categories-v4', 'beauty_personal_care', 700),
    ('rinovyx-flat-7-percent-universal-categories-v4', 'food_grocery', 700),
    ('rinovyx-flat-7-percent-universal-categories-v4', 'toys_children', 700),
    ('rinovyx-flat-7-percent-universal-categories-v4', 'books_stationery', 700);
`);

exports.down = () => {
  throw new Error('Migration 157 is forward-only: policy acceptance and order snapshots must remain immutable.');
};
