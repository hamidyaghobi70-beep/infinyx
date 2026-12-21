exports.shorthands = undefined;

/**
 * The shared rate-limit store performs bounded deletion of expired HMAC-keyed
 * counters during increment(). The application role already owns the counter
 * lifecycle API (resetKey/resetAll); grant only the missing table privilege
 * required by the scheduled cleanup path.
 */
exports.up = pgm => pgm.sql(`
  GRANT DELETE ON TABLE public.api_rate_limit_counters TO infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  REVOKE DELETE ON TABLE public.api_rate_limit_counters FROM infinyx_app;
`);
