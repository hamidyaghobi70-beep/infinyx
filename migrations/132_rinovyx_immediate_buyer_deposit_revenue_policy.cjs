exports.shorthands = undefined;

/**
 * Publishes the founder-approved immediate buyer-deposit revenue policy.
 * This only versions seller-facing policy text and the eight equal deposit
 * rates. It does not change financial ledger behavior, enable checkout, or
 * authorize live money movement. Those require separate forward-only work.
 */
exports.up = pgm => pgm.sql(`
  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-buyer-deposit-immediate-revenue-v1',
    'RINOVYX V1 immediate buyer deposit revenue — eight categories',
    '322047a9aa94a331719a53303f8d4526500df899ddbb7e8d69c65a81cefdfdcc',
    '2026-12-23T00:00:00Z'
  );

  INSERT INTO public.rinovyx_commission_category_rates
    (policy_version, category_code, rate_bps)
  VALUES
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'apparel_bags_shoes', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'jewelry_accessories', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'home_kitchen_decor', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'handicrafts_art', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'beauty_personal_care', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'food_grocery', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'toys_children', 700),
    ('rinovyx-buyer-deposit-immediate-revenue-v1', 'books_stationery', 700);
`);

exports.down = () => {
  throw new Error('Migration 132 is forward-only to preserve immutable published policy history.');
};
