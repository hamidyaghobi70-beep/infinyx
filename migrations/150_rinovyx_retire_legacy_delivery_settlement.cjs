exports.shorthands = undefined;

/**
 * Retires the superseded buyer delivery-response and two-hour commission
 * settlement execution paths. Historical tables and events remain untouched.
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

  CREATE OR REPLACE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    -- Seller commission settlement and the two-hour buyer acceptance path
    -- are not part of the current V1 buyer-deposit model.
    RETURN false;
  END;
  $function$;

  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text, uuid) IS
    'Retired for current RINOVYX V1. Buyer deposit is not seller commission; this function is a fail-closed no-op.';
  COMMENT ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) IS
    'Retired for current RINOVYX V1. Buyer and seller agree directly on delivery and return terms.';
`);

exports.down = () => {
  throw new Error(
    'Migration 150 is forward-only. Re-enabling the superseded delivery/commission workflow requires a separately reviewed successor migration.'
  );
};
