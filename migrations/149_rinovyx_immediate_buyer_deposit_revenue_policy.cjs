exports.shorthands = undefined;

/**
 * Publishes the founder-approved simple V1 buyer-deposit model.
 *
 * The 7% buyer deposit is RINOVYX revenue immediately after manual payment
 * verification. It is not seller commission and is not held for delivery.
 * Historical policy versions and seller acceptances remain immutable.
 *
 * Financial ledger recognition/refund semantics are handled by a separate
 * reviewed forward migration; this migration only publishes the new terms.
 */
exports.up = pgm => pgm.sql(`
  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-buyer-deposit-immediate-revenue-v1',
    'RINOVYX V1 simple 7 percent buyer deposit and seller-buyer agreement',
    '322047a9aa94a331719a53303f8d4526500df899ddbb7e8d69c65a81cefdfdcc',
    clock_timestamp()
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
  throw new Error(
    'Migration 149 is forward-only: seller acceptances and policy references are immutable. Publish a reviewed successor policy instead.'
  );
};
