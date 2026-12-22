exports.shorthands = undefined;

/**
 * Publishes the founder-approved immediate buyer-deposit revenue policy.
 * Retires the superseded delivery-notice / two-hour buyer-response commission
 * settlement entry points without deleting historical events or migrations.
 * Live payment collection and refunds remain disabled pending the separate
 * bank, accounting, legal and staging gates.
 */
exports.up = pgm => pgm.sql(`
  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-buyer-deposit-immediate-revenue-v1',
    'RINOVYX V1 immediate buyer deposit revenue and seller-confirmed return refund',
    '322047a9aa94a331719a53303f8d4526500df899ddbb7e8d69c65a81cefdfdcc',
    clock_timestamp()
  );

  -- The existing order-quote path reads this rate table to calculate the
  -- buyer deposit. Keep the eight V1 category rates at 700 bps, while the
  -- seller-facing V7 terms explicitly state that this is not seller commission.
  -- Migration 148 may already have installed the universal-rate trigger.
  DO $migration$
  BEGIN
    IF to_regprocedure('public.enforce_rinovyx_universal_commission_rate()') IS NOT NULL THEN
      EXECUTE $ddl$
        CREATE OR REPLACE FUNCTION public.enforce_rinovyx_universal_commission_rate()
        RETURNS trigger LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $function$
        BEGIN
          IF NEW.rate_bps IS DISTINCT FROM 700
             OR (
               NEW.policy_version NOT LIKE 'rinovyx-flat-7-percent-universal-categories-%'
               AND NEW.policy_version <> 'rinovyx-buyer-deposit-immediate-revenue-v1'
             ) THEN
            RAISE EXCEPTION 'New RINOVYX category rates must use the approved universal 7 percent policy family or the immediate buyer-deposit policy'
              USING ERRCODE = '23514';
          END IF;
          RETURN NEW;
        END;
        $function$;
      $ddl$;
    END IF;
  END;
  $migration$;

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

  -- The old delivery-notice / two-hour response workflow is not part of the
  -- current V1 model. Keep its schema and event history, but close its runtime
  -- entry points and make any legacy trigger-driven settlement fail closed.
  REVOKE ALL ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text)
    FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text)
    FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)
    FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    FROM PUBLIC, rinovyx_financial_worker;

  CREATE OR REPLACE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    -- Retired for current RINOVYX V1: buyer deposit is immediate platform
    -- revenue after manual payment approval, not a seller commission.
    RETURN false;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text, uuid)
    FROM PUBLIC, infinyx_app, rinovyx_financial_worker;
`);

exports.down = () => {
  throw new Error(
    'Migration 149 is forward-only: policy acceptance and historical financial evidence must remain immutable.'
  );
};
