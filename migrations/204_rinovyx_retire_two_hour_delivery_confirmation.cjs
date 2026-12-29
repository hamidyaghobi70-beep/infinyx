exports.shorthands = undefined;

/**
 * Retires the legacy two-hour seller delivery-notice / buyer-response workflow
 * from the V1 application role. Historical tables and evidence are preserved.
 * V1 delivery arrangements are agreed directly between buyer and seller.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regprocedure('public.rinovyx_record_delivery_notice(uuid,text)') IS NULL
     OR to_regprocedure('public.rinovyx_submit_buyer_delivery_response(bytea,text,text)') IS NULL
     OR to_regprocedure('public.rinovyx_auto_confirm_expired_delivery_windows(integer)') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_app'
     ) THEN
    RAISE EXCEPTION 'Legacy RINOVYX delivery confirmation retirement prerequisites are missing';
  END IF;
END;
$preflight$;

REVOKE EXECUTE ON FUNCTION public.rinovyx_record_delivery_notice(uuid,text)
  FROM PUBLIC, infinyx_app;
REVOKE EXECUTE ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea,text,text)
  FROM PUBLIC, infinyx_app;
REVOKE EXECUTE ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)
  FROM PUBLIC, infinyx_app;

COMMENT ON FUNCTION public.rinovyx_record_delivery_notice(uuid,text) IS
  'Legacy V1 delivery notice retired by migration 204; seller/buyer delivery arrangements are outside platform deadline management.';
COMMENT ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea,text,text) IS
  'Legacy V1 two-hour buyer delivery response retired by migration 204; historical evidence is retained.';
COMMENT ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) IS
  'Legacy V1 two-hour auto-confirm worker retired by migration 204; no buyer consent is inferred from elapsed time.';

`);

exports.down = () => {
  throw new Error('Migration 204 is forward-only: retired buyer delivery workflow privileges must not be restored.');
};
