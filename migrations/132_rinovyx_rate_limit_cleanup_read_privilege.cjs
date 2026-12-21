exports.shorthands = undefined;

/**
 * The bounded expiry cleanup CTE reads key_hash and reset_at before deleting
 * expired counters. Grant column-level SELECT only for those two fields.
 */
exports.up = pgm => pgm.sql(`
  GRANT SELECT (key_hash, reset_at)
  ON TABLE public.api_rate_limit_counters
  TO infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  REVOKE SELECT (key_hash, reset_at)
  ON TABLE public.api_rate_limit_counters
  FROM infinyx_app;
`);
