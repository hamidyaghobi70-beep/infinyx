exports.shorthands = undefined;

/**
 * Restores the intended private ACL for platform authorization and trigger-only
 * SECURITY DEFINER functions. Also prevents future migration-owned functions
 * from inheriting PUBLIC EXECUTE by default.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app')
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_app') THEN
      RAISE EXCEPTION 'Expected RINOVYX application and migration roles are missing';
    END IF;

    IF to_regprocedure('public.platform_check_permission(uuid,text)') IS NULL
       OR to_regprocedure('public.record_rinovyx_phone_otp_audit_event()') IS NULL
       OR to_regprocedure('public.validate_rinovyx_order_item_commission_rate()') IS NULL
       OR to_regprocedure('public.validate_rinovyx_phone_otp_acceptance()') IS NULL THEN
      RAISE EXCEPTION 'Expected platform authorization or trigger function is missing';
    END IF;
  END;
  $preflight$;

  REVOKE ALL ON FUNCTION public.platform_check_permission(uuid,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_check_permission(uuid,text) TO infinyx_app;

  REVOKE ALL ON FUNCTION public.record_rinovyx_phone_otp_audit_event() FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_order_item_commission_rate() FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_phone_otp_acceptance() FROM PUBLIC, infinyx_app;

  ALTER DEFAULT PRIVILEGES FOR ROLE rinovyx_app IN SCHEMA public
    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
`);

exports.down = () => {
  throw new Error('Migration 189 is forward-only: restoring PUBLIC function execution would weaken the RINOVYX security boundary.');
};
