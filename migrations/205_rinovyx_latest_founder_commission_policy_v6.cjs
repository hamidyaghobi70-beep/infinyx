exports.shorthands = undefined;

/**
 * Publishes the latest founder-approved V1 seller commission terms:
 * buyer-paid manual 7% RINOVYX commission, seller-direct 93%, platform-share
 * refunds, and no platform-managed delivery deadline/two-hour workflow.
 * Prior policy versions and acceptance records remain immutable history.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regclass('public.rinovyx_commission_policy_versions') IS NULL
     OR to_regclass('public.rinovyx_commission_category_rates') IS NULL THEN
    RAISE EXCEPTION 'RINOVYX commission policy tables are missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.rinovyx_commission_policy_versions
     WHERE policy_version='rinovyx-flat-7-percent-universal-categories-v6'
  ) THEN
    RAISE EXCEPTION 'Latest RINOVYX V1 commission policy already exists; refusing unknown definition';
  END IF;
END;
$preflight$;

INSERT INTO public.rinovyx_commission_policy_versions
  (policy_version,title,terms_digest,effective_at)
VALUES (
  'rinovyx-flat-7-percent-universal-categories-v6',
  'RINOVYX V1 buyer-paid manual 7 percent commission — platform-share refunds and seller-agreed delivery',
  '4d2f6f4b1a6149df7a4c1af793f7e7a24f78d5fa3ed99106cd3d1c716e806957',
  clock_timestamp()
);

INSERT INTO public.rinovyx_commission_category_rates
  (policy_version,category_code,rate_bps)
VALUES
  ('rinovyx-flat-7-percent-universal-categories-v6','apparel_bags_shoes',700),
  ('rinovyx-flat-7-percent-universal-categories-v6','jewelry_accessories',700),
  ('rinovyx-flat-7-percent-universal-categories-v6','home_kitchen_decor',700),
  ('rinovyx-flat-7-percent-universal-categories-v6','handicrafts_art',700),
  ('rinovyx-flat-7-percent-universal-categories-v6','beauty_personal_care',700),
  ('rinovyx-flat-7-percent-universal-categories-v6','food_grocery',700),
  ('rinovyx-flat-7-percent-universal-categories-v6','toys_children',700),
  ('rinovyx-flat-7-percent-universal-categories-v6','books_stationery',700);
`);

exports.down = () => {
  throw new Error('Migration 205 is forward-only: commission policy and seller acceptance history must remain immutable.');
};
