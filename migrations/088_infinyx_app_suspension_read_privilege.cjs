exports.shorthands = undefined;

/**
 * The seller order workflow reads only the tenant-scoped suspension state.
 * RLS remains the boundary; the application role receives no write privilege.
 */
exports.up = pgm => {
  pgm.sql(`
    GRANT SELECT ON public.rinovyx_merchant_service_suspensions TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 088 is forward-only to preserve the least-privilege suspension read boundary.');
};
