exports.shorthands = undefined;

/**
 * Publishes the corrected current V1 policy with seller-controlled delivery.
 * Prior versions and their acceptance records remain immutable history.
 */
exports.up = pgm => pgm.sql(`
  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-flat-7-percent-universal-categories-v5',
    'RINOVYX V1 universal 7 percent platform revenue — seller-controlled delivery',
    '9938d49e76f5c958537db468045ecbef243aa25af142b972f39cc76e94e1494f',
    clock_timestamp()
  );

  INSERT INTO public.rinovyx_commission_category_rates
    (policy_version, category_code, rate_bps)
  VALUES
    ('rinovyx-flat-7-percent-universal-categories-v5', 'apparel_bags_shoes', 700),
    ('rinovyx-flat-7-percent-universal-categories-v5', 'jewelry_accessories', 700),
    ('rinovyx-flat-7-percent-universal-categories-v5', 'home_kitchen_decor', 700),
    ('rinovyx-flat-7-percent-universal-categories-v5', 'handicrafts_art', 700),
    ('rinovyx-flat-7-percent-universal-categories-v5', 'beauty_personal_care', 700),
    ('rinovyx-flat-7-percent-universal-categories-v5', 'food_grocery', 700),
    ('rinovyx-flat-7-percent-universal-categories-v5', 'toys_children', 700),
    ('rinovyx-flat-7-percent-universal-categories-v5', 'books_stationery', 700);
`);

exports.down = () => {
  throw new Error('Migration 161 is forward-only: seller policy and acceptance history must remain immutable.');
};
