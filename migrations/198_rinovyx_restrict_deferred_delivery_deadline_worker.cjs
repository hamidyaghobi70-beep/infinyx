exports.shorthands = undefined;

/**
 * The two-hour automatic delivery-deadline processor is deferred from the
 * initial five-store pilot. It is a cross-tenant worker operation, not an
 * application-runtime capability. Keep it owner-only until a separately
 * authenticated and reviewed deadline-worker role is provisioned.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app'
    ) OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_runtime'
    ) THEN
      RAISE EXCEPTION 'Expected RINOVYX application and runtime roles are missing';
    END IF;

    IF to_regprocedure('public.rinovyx_auto_confirm_expired_delivery_windows(integer)') IS NULL THEN
      RAISE EXCEPTION 'Expected two-hour delivery-deadline worker function is missing';
    END IF;
  END;
  $preflight$;

  REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)
    FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)
    FROM infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)
    FROM rinovyx_runtime;
`);

exports.down = () => {
  throw new Error('Migration 198 is forward-only: the deferred cross-tenant deadline worker must remain unavailable to application runtime.');
};
