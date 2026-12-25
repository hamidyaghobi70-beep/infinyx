exports.shorthands = undefined;

/**
 * The two-hour automatic delivery-deadline processor is deferred from the
 * initial five-store pilot. It is a cross-tenant worker operation, not an
 * application-runtime capability. Keep it owner-only until a separately
 * authenticated and reviewed deadline-worker role is provisioned.
 *
 * CI migration rehearsals may not provision application roles. Revoke PUBLIC
 * unconditionally, then revoke explicit app/runtime grants when those roles
 * exist. This preserves the same fail-closed result in both environments.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.rinovyx_auto_confirm_expired_delivery_windows(integer)') IS NULL THEN
      RAISE EXCEPTION 'Expected two-hour delivery-deadline worker function is missing';
    END IF;
  END;
  $preflight$;

  REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer)
    FROM PUBLIC;

  DO $revoke_roles$
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app') THEN
      EXECUTE 'REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) FROM infinyx_app';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_runtime') THEN
      EXECUTE 'REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) FROM rinovyx_runtime';
    END IF;
  END;
  $revoke_roles$;
`);

exports.down = () => {
  throw new Error('Migration 198 is forward-only: the deferred cross-tenant deadline worker must remain unavailable to application runtime.');
};
