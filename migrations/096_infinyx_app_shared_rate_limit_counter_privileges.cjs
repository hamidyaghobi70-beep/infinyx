exports.shorthands = undefined;

/**
 * Grant the least-privilege application role access to the shared, HMAC-keyed
 * API rate-limit counters. The table is global (not tenant data) because
 * throttling must remain consistent across application instances and tenants.
 */
exports.up = pgm => {
  pgm.sql(`
    REVOKE ALL ON TABLE public.api_rate_limit_counters FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE, DELETE
      ON TABLE public.api_rate_limit_counters TO infinyx_app;
  `);
};

exports.down = pgm => {
  pgm.sql(`
    REVOKE ALL ON TABLE public.api_rate_limit_counters FROM infinyx_app;
  `);
};
