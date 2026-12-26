exports.shorthands = undefined;

/**
 * Corrects the live PUBLIC EXECUTE drift on the platform permission checker
 * and trigger-only SECURITY DEFINER functions. Also changes future function
 * defaults for the migration owner so new public-schema functions do not
 * inherit PUBLIC EXECUTE accidentally.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_app') THEN
      RAISE EXCEPTION 'RINOVYX application role is required';
    END IF;
    IF to_regprocedure('public.platform_check_permission(uuid,text)') IS NULL
       OR to_regprocedure('public.record_rinovyx_phone_otp_audit_event()') IS NULL
       OR to_regprocedure('public.validate_rinovyx_order_item_commission_rate()') IS NULL
       OR to_regprocedure('public.validate_rinovyx_phone_otp_acceptance()') IS NULL THEN
      RAISE EXCEPTION 'Expected platform permission or trigger function is missing';
    END IF;
  END;
  $preflight$;

  DO $defaults$
  BEGIN
    -- Harden the actual login running this migration (Neon uses rinovyx_app;
    -- disposable rehearsals use their own isolated migration identity).
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC',
      session_user
    );
  END;
  $defaults$;

  REVOKE ALL ON FUNCTION public.platform_check_permission(uuid,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_check_permission(uuid,text) TO infinyx_app;

  REVOKE ALL ON FUNCTION public.record_rinovyx_phone_otp_audit_event() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_order_item_commission_rate() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.validate_rinovyx_phone_otp_acceptance() FROM PUBLIC;
`);

exports.down = () => {
  throw new Error('Migration 189 is forward-only: PUBLIC function execution must remain revoked.');
};
