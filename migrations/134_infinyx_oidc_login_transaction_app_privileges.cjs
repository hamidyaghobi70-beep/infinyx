exports.shorthands = undefined;

/**
 * The OIDC BFF stores only hashed state/browser bindings and an encrypted
 * transaction payload. Grant the runtime role only the columns and operations
 * required to create, atomically consume, and purge those short-lived records.
 */
exports.up = pgm => pgm.sql(`
  GRANT INSERT (state_hash, browser_binding_hash, encrypted_transaction, expires_at)
  ON TABLE public.web_login_transactions
  TO infinyx_app;

  GRANT SELECT (state_hash, browser_binding_hash, encrypted_transaction, expires_at, consumed_at)
  ON TABLE public.web_login_transactions
  TO infinyx_app;

  GRANT UPDATE (consumed_at)
  ON TABLE public.web_login_transactions
  TO infinyx_app;

  GRANT DELETE
  ON TABLE public.web_login_transactions
  TO infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  REVOKE DELETE
  ON TABLE public.web_login_transactions
  FROM infinyx_app;

  REVOKE UPDATE (consumed_at)
  ON TABLE public.web_login_transactions
  FROM infinyx_app;

  REVOKE SELECT (state_hash, browser_binding_hash, encrypted_transaction, expires_at, consumed_at)
  ON TABLE public.web_login_transactions
  FROM infinyx_app;

  REVOKE INSERT (state_hash, browser_binding_hash, encrypted_transaction, expires_at)
  ON TABLE public.web_login_transactions
  FROM infinyx_app;
`);
