exports.shorthands = undefined;

/**
 * The application rate-limit store owns only the counter lifecycle columns.
 * Keep grants column-scoped so unrelated counter metadata remains inaccessible.
 */
exports.up = pgm => pgm.sql(`
  GRANT SELECT (total_hits)
  ON TABLE public.api_rate_limit_counters
  TO infinyx_app;

  GRANT INSERT (key_hash, total_hits, reset_at)
  ON TABLE public.api_rate_limit_counters
  TO infinyx_app;

  GRANT UPDATE (total_hits, reset_at, updated_at)
  ON TABLE public.api_rate_limit_counters
  TO infinyx_app;
`);

exports.down = pgm.sql ? pgm => pgm.sql(`
  REVOKE UPDATE (total_hits, reset_at, updated_at)
  ON TABLE public.api_rate_limit_counters
  FROM infinyx_app;

  REVOKE INSERT (key_hash, total_hits, reset_at)
  ON TABLE public.api_rate_limit_counters
  FROM infinyx_app;

  REVOKE SELECT (total_hits)
  ON TABLE public.api_rate_limit_counters
  FROM infinyx_app;
`) : undefined;
