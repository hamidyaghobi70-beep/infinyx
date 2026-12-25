exports.shorthands = undefined;

/**
 * Publishes the current founder-approved V1 seller terms as a new immutable
 * version. The flat 7% rate remains unchanged; sellers must explicitly accept
 * the updated one-assistant, contact-disclosure and 72-hour delivery terms.
 */
exports.up = pgm => pgm.sql(`
  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-flat-7-percent-eight-categories-v2',
    'RINOVYX V1 current seller terms — Rina only, deposit-gated contacts and 72-hour delivery',
    '49148a8e56977db9cfc4bfee7cb0b96b67281e5eae912160e14ec08e3f823a27',
    clock_timestamp()
  );

  INSERT INTO public.rinovyx_commission_category_rates
    (policy_version, category_code, rate_bps)
  VALUES
    ('rinovyx-flat-7-percent-eight-categories-v2', 'apparel_bags_shoes', 700),
    ('rinovyx-flat-7-percent-eight-categories-v2', 'jewelry_accessories', 700),
    ('rinovyx-flat-7-percent-eight-categories-v2', 'home_kitchen_decor', 700),
    ('rinovyx-flat-7-percent-eight-categories-v2', 'handicrafts_art', 700),
    ('rinovyx-flat-7-percent-eight-categories-v2', 'beauty_personal_care', 700),
    ('rinovyx-flat-7-percent-eight-categories-v2', 'food_grocery', 700),
    ('rinovyx-flat-7-percent-eight-categories-v2', 'toys_children', 700),
    ('rinovyx-flat-7-percent-eight-categories-v2', 'books_stationery', 700);
`);

exports.down = () => {
  throw new Error('Migration 147 is forward-only: seller terms and rate-policy acceptance history must remain immutable.');
};
