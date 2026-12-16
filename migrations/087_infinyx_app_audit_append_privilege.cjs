exports.shorthands = undefined;

/**
 * Permit the application role to append minimal tenant-scoped security audit
 * events while preserving read, update, and delete restrictions.
 */
exports.up = pgm => {
  pgm.sql(`
    GRANT INSERT, SELECT (event_id)
      ON public.security_audit_events TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 087 is forward-only to preserve durable security audit capability.');
};
