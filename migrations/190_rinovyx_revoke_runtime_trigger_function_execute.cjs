exports.shorthands = undefined;

/**
 * Trigger-only SECURITY DEFINER functions are invoked by PostgreSQL's trigger
 * machinery. The application role does not need direct EXECUTE permission.
 * Migration 189 first removes PUBLIC EXECUTE; this follow-up also removes any
 * explicit legacy grant to the application role.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app') THEN
      RAISE EXCEPTION 'Expected RINOVYX application role is missing';
    END IF;

    IF to_regprocedure('public.record_rinovyx_phone_otp_audit_event()') IS NULL
       OR to_regprocedure('public.validate_rinovyx_order_item_commission_rate()') IS NULL
       OR to_regprocedure('public.validate_rinovyx_phone_otp_acceptance()') IS NULL THEN
      RAISE EXCEPTION 'Expected trigger-only SECURITY DEFINER function is missing';
    END IF;
  END;
  $preflight$;

  REVOKE ALL ON FUNCTION public.record_rinovyx_phone_otp_audit_event() FROM infinyx_app;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_order_item_commission_rate() FROM infinyx_app;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_phone_otp_acceptance() FROM infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 190 is forward-only: direct execution of trigger-only functions must remain revoked.');
};
