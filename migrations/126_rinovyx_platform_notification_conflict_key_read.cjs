exports.shorthands = undefined;

/**
 * Gives the isolated notification writer only the conflict-key read access
 * required by INSERT ... ON CONFLICT DO NOTHING. It does not expose notification
 * payloads or grant table-level SELECT to the writer or application role.
 */
exports.up = pgm => pgm.sql(`
  DO $roles$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = 'infinyx_platform_notification_writer'
    ) THEN
      RAISE EXCEPTION 'Platform notification writer role is missing';
    END IF;
    IF to_regclass('public.rinovyx_platform_purchase_notifications') IS NULL THEN
      RAISE EXCEPTION 'Platform purchase notification table is missing';
    END IF;
  END;
  $roles$;

  GRANT SELECT (source_event_id, recipient_user_id)
    ON public.rinovyx_platform_purchase_notifications
    TO infinyx_platform_notification_writer;

  REVOKE SELECT ON public.rinovyx_platform_purchase_notifications
    FROM PUBLIC, infinyx_app;

`);

exports.down = () => {
  throw new Error('Migration 126 is forward-only to preserve notification authorization and audit history.');
};
