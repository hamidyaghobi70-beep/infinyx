exports.shorthands = undefined;

/**
 * Retires the V1 two-hour delivery-response and seller-commission release
 * workflow. The buyer/seller agreement is direct; the platform no longer sets
 * a universal delivery deadline or waits for buyer confirmation to recognize
 * its deposit revenue.
 *
 * The old tables and events remain as immutable historical evidence. No
 * historical rows are deleted or rewritten.
 */
exports.up = pgm => pgm.sql(`
  REVOKE ALL ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text)
    FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text)
    FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)
    FROM PUBLIC, infinyx_app;

  REVOKE EXECUTE ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer)
    FROM PUBLIC, rinovyx_financial_worker;
  REVOKE EXECUTE ON FUNCTION public.rinovyx_release_financial_settlement_hold(text, uuid, text, text, text)
    FROM PUBLIC, rinovyx_financial_worker;

  CREATE OR REPLACE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    -- Retired for current RINOVYX V1. The buyer deposit is platform revenue
    -- immediately after manual verification; it is never offset against a
    -- seller commission after delivery or a two-hour response window.
    RETURN false;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text, uuid)
    FROM PUBLIC, infinyx_app, rinovyx_financial_worker;

  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text, uuid) IS
    'Retired for current RINOVYX V1. Returns false and never runs a delivery-based commission settlement.';
`);

exports.down = () => {
  throw new Error('Migration 150 is forward-only: the superseded delivery and commission-settlement workflow must not be re-enabled.');
};
