exports.shorthands = undefined;

/**
 * Retire the V1 two-hour delivery-confirmation automation.
 *
 * Historical workflow rows and immutable events remain untouched. The
 * seller/buyer delivery arrangement is now outside RINOVYX deadline control.
 * This migration only removes application execution rights for the legacy
 * notice, buyer-response and auto-confirm entry points.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.rinovyx_record_delivery_notice(uuid,text)') IS NULL
       OR to_regprocedure('public.rinovyx_submit_buyer_delivery_response(bytea,text,text)') IS NULL
       OR to_regprocedure('public.rinovyx_auto_confirm_expired_delivery_windows(integer)') IS NULL
       OR to_regprocedure('public.rinovyx_process_pending_commission_settlements(integer)') IS NULL
       OR to_regprocedure('public.rinovyx_try_settle_commission(text,uuid)') IS NULL
       OR to_regprocedure('public.rinovyx_settle_after_delivery_transition()') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      RAISE EXCEPTION 'Expected legacy delivery workflow functions are missing; refusing partial retirement';
    END IF;
  END;
  $preflight$;

  REVOKE ALL ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text)
    FROM PUBLIC, infinyx_app, rinovyx_financial_worker;
  REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text)
    FROM PUBLIC, infinyx_app, rinovyx_financial_worker;
  REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)
    FROM PUBLIC, infinyx_app, rinovyx_financial_worker;

  CREATE OR REPLACE FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(
    requested_limit integer DEFAULT 100
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $retired$
  BEGIN
    RETURN 0;
  END;
  $retired$;

  COMMENT ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text) IS
    'Retired by migration 132. Delivery method and timing are agreed directly by buyer and seller; historical evidence is retained.';
  COMMENT ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text) IS
    'Retired by migration 132. No platform-managed two-hour buyer delivery response window; historical evidence is retained.';
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    FROM PUBLIC, infinyx_app, rinovyx_financial_worker;

  DROP TRIGGER IF EXISTS rinovyx_delivery_commission_settlement
    ON public.rinovyx_delivery_confirmation_workflows;
  DROP FUNCTION public.rinovyx_settle_after_delivery_transition();

  CREATE OR REPLACE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $retired$
  BEGIN
    RETURN false;
  END;
  $retired$;

  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text, uuid)
    FROM PUBLIC, infinyx_app, rinovyx_financial_worker;

  COMMENT ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) IS
    'Retired by migration 132. No automated delivery deadline or auto-confirmation; historical evidence is retained.';
  COMMENT ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) IS
    'Retired by migration 132. The function is a fail-closed no-op; RINOVYX no longer manages delivery deadlines or automatic confirmation.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text, uuid) IS
    'Retired by migration 132. Legacy delivery-triggered commission settlement is disabled; current V1 platform fee is not delivery-gated.';
  COMMENT ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) IS
    'Retired by migration 132. Legacy delivery-based commission settlement recovery is disabled pending the current V1 platform-fee accounting implementation.';
`);

exports.down = () => {
  throw new Error('Migration 132 is forward-only; re-enabling the retired delivery workflow requires a separately reviewed product and security migration.');
};
