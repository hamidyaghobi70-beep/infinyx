exports.shorthands = undefined;

/**
 * Restore only the SQL privileges required by the PostgreSQL OIDC login and
 * durable web-session stores. Grants belong to the NOLOGIN application group;
 * the LOGIN runtime role inherits them and receives no direct table grants.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = 'infinyx_app' AND NOT rolcanlogin
    ) THEN
      RAISE EXCEPTION 'infinyx_app must exist as a NOLOGIN privilege group';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = 'rinovyx_runtime'
         AND rolcanlogin AND rolinherit
         AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
         AND NOT rolreplication AND NOT rolbypassrls
    ) THEN
      RAISE EXCEPTION 'rinovyx_runtime must be a restricted inheriting LOGIN role';
    END IF;

    IF NOT pg_catalog.pg_has_role('rinovyx_runtime', 'infinyx_app', 'USAGE') THEN
      RAISE EXCEPTION 'rinovyx_runtime must inherit infinyx_app';
    END IF;

    IF to_regclass('public.web_sessions') IS NULL
       OR to_regclass('public.web_login_transactions') IS NULL
       OR to_regclass('public.user_account_security') IS NULL
       OR to_regclass('public.user_external_identities') IS NULL
       OR to_regclass('public.user_external_identity_lifecycle') IS NULL
       OR to_regclass('public.user_account_session_revocation_outbox') IS NULL
       OR to_regclass('public.identity_session_revocation_outbox') IS NULL
       OR to_regprocedure('public.user_session_security_generation_matches(uuid, integer)') IS NULL
       OR to_regprocedure('public.lock_active_external_identity_lifecycle(uuid, text, text)') IS NULL THEN
      RAISE EXCEPTION 'Required OIDC/session schema or security functions are missing';
    END IF;
  END;
  $preflight$;

  GRANT USAGE ON SCHEMA public TO infinyx_app;

  REVOKE ALL PRIVILEGES ON TABLE public.web_sessions FROM infinyx_app;
  REVOKE ALL PRIVILEGES ON TABLE public.web_login_transactions FROM infinyx_app;
  REVOKE ALL PRIVILEGES ON TABLE public.user_account_security,
                                         public.user_external_identities,
                                         public.user_external_identity_lifecycle,
                                         public.user_account_session_revocation_outbox,
                                         public.identity_session_revocation_outbox
    FROM infinyx_app;

  -- Migration 015 left column-level retry telemetry writes on the outboxes.
  -- Revoke those separately; table-level REVOKE does not clear column ACLs.
  REVOKE UPDATE (attempts, last_error_code)
    ON TABLE public.user_account_session_revocation_outbox,
              public.identity_session_revocation_outbox
    FROM infinyx_app;

  GRANT SELECT, INSERT, UPDATE
    ON TABLE public.web_sessions TO infinyx_app;

  GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE public.web_login_transactions TO infinyx_app;

  GRANT SELECT
    ON TABLE public.user_account_security,
              public.user_external_identities,
              public.user_external_identity_lifecycle,
              public.user_account_session_revocation_outbox,
              public.identity_session_revocation_outbox
    TO infinyx_app;

  GRANT EXECUTE
    ON FUNCTION public.user_session_security_generation_matches(uuid, integer),
                public.lock_active_external_identity_lifecycle(uuid, text, text)
    TO infinyx_app;

  DO $verify$
  BEGIN
    IF has_table_privilege('rinovyx_runtime', 'public.web_sessions', 'SELECT') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.web_sessions', 'INSERT') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.web_sessions', 'UPDATE') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.web_sessions', 'DELETE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.web_sessions', 'TRUNCATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.web_login_transactions', 'SELECT') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.web_login_transactions', 'INSERT') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.web_login_transactions', 'UPDATE') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.web_login_transactions', 'DELETE') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.web_login_transactions', 'TRUNCATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_account_security', 'TRUNCATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_external_identities', 'TRUNCATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_external_identity_lifecycle', 'TRUNCATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_account_session_revocation_outbox', 'TRUNCATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.identity_session_revocation_outbox', 'TRUNCATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_external_identities', 'SELECT') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_external_identity_lifecycle', 'SELECT') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_account_security', 'SELECT') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_account_session_revocation_outbox', 'SELECT') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.identity_session_revocation_outbox', 'SELECT') IS NOT TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_account_security', 'INSERT') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_account_security', 'UPDATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_account_security', 'DELETE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_external_identities', 'INSERT') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_external_identities', 'UPDATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_external_identities', 'DELETE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_external_identity_lifecycle', 'INSERT') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_external_identity_lifecycle', 'UPDATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_external_identity_lifecycle', 'DELETE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_account_session_revocation_outbox', 'INSERT') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_account_session_revocation_outbox', 'UPDATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.user_account_session_revocation_outbox', 'DELETE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.identity_session_revocation_outbox', 'INSERT') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.identity_session_revocation_outbox', 'UPDATE') IS TRUE
       OR has_table_privilege('rinovyx_runtime', 'public.identity_session_revocation_outbox', 'DELETE') IS TRUE
       OR has_any_column_privilege('rinovyx_runtime', 'public.user_account_security', 'INSERT') IS TRUE
       OR has_any_column_privilege('rinovyx_runtime', 'public.user_account_security', 'UPDATE') IS TRUE
       OR has_any_column_privilege('rinovyx_runtime', 'public.user_external_identities', 'INSERT') IS TRUE
       OR has_any_column_privilege('rinovyx_runtime', 'public.user_external_identities', 'UPDATE') IS TRUE
       OR has_any_column_privilege('rinovyx_runtime', 'public.user_external_identity_lifecycle', 'INSERT') IS TRUE
       OR has_any_column_privilege('rinovyx_runtime', 'public.user_external_identity_lifecycle', 'UPDATE') IS TRUE
       OR has_any_column_privilege('rinovyx_runtime', 'public.user_account_session_revocation_outbox', 'INSERT') IS TRUE
       OR has_any_column_privilege('rinovyx_runtime', 'public.user_account_session_revocation_outbox', 'UPDATE') IS TRUE
       OR has_any_column_privilege('rinovyx_runtime', 'public.identity_session_revocation_outbox', 'INSERT') IS TRUE
       OR has_any_column_privilege('rinovyx_runtime', 'public.identity_session_revocation_outbox', 'UPDATE') IS TRUE
       OR has_function_privilege('rinovyx_runtime', 'public.user_session_security_generation_matches(uuid, integer)', 'EXECUTE') IS NOT TRUE
       OR has_function_privilege('rinovyx_runtime', 'public.lock_active_external_identity_lifecycle(uuid, text, text)', 'EXECUTE') IS NOT TRUE THEN
      RAISE EXCEPTION 'rinovyx_runtime does not have the exact required OIDC/session privileges';
    END IF;
  END;
  $verify$;
`);

exports.down = () => {
  throw new Error('Migration 201 is forward-only: removing the runtime OIDC/session grants would disable authentication.');
};
