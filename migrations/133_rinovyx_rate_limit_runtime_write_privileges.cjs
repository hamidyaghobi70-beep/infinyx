exports.shorthands = undefined;

/**
 * The runtime counter upsert needs narrowly scoped INSERT/UPDATE privileges.
 * SELECT remains column-scoped so the app can read only fields used by the
 * counter store and its bounded expiry cleanup.
 */
exports.up = pgm => pgm.sql(`
  GRANT INSERT (key_hash, total_hits, reset_at)
  ON TABLE public.api_rate_limit_counters
  TO infinyx_app;

  GRANT UPDATE (total_hits, reset_at, updated_at)
  ON TABLE public.api_rate_limit_counters
  TO infinyx_app;

  GRANT SELECT (total_hits)
  ON TABLE public.api_rate_limit_counters
  TO infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  REVOKE INSERT (key_hash, total_hits, reset_at)
  ON TABLE public.api_rate_limit_counters
  FROM infinyx_app;

  REVOKE UPDATE (total_hits, reset_at, updated_at)
  ON TABLE public.api_rate_limit_counters
  FROM infinyx_app;

  REVOKE SELECT (total_hits)
  ON TABLE public.api_rate_limit_counters
  FROM infinyx_app;
`);
