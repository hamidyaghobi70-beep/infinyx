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
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_financial_worker') THEN
      RAISE EXCEPTION 'Expected legacy delivery workflow functions are missing; refusing partial retirement';
    END IF;
  END;
  $preflight$;

  REVOKE ALL ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text)
    FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text)
    FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)
    FROM PUBLIC, infinyx_app;

  COMMENT ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text) IS
    'Retired by migration 132. Delivery method and timing are agreed directly by buyer and seller; historical evidence is retained.';
  COMMENT ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text) IS
    'Retired by migration 132. No platform-managed two-hour buyer delivery response window; historical evidence is retained.';
  REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    FROM PUBLIC, infinyx_app, rinovyx_financial_worker;

  COMMENT ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) IS
    'Retired by migration 132. No automated delivery deadline or auto-confirmation; historical evidence is retained.';
  COMMENT ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) IS
    'Retired by migration 132. Legacy delivery-based commission settlement recovery is disabled pending the current V1 platform-fee accounting implementation.';
`);

exports.down = () => {
  throw new Error('Migration 132 is forward-only; re-enabling the retired delivery workflow requires a separately reviewed product and security migration.');
};
