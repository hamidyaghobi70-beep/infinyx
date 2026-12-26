exports.shorthands = undefined;

/**
 * Moves the two database-owned session-revocation completion routines away
 * from the privileged migration login and out of the shared application
 * privilege group. A future isolated worker login may inherit the dedicated
 * NOLOGIN executor role; no worker credential is provisioned by this change.
 *
 * The executor receives only the columns required to lock and complete the
 * revocation outbox rows and mark matching web sessions revoked. It receives
 * no table-wide SELECT/UPDATE, no RLS bypass, and no schema CREATE privilege
 * after ownership transfer.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.complete_identity_session_revocation(uuid,uuid)') IS NULL
       OR to_regprocedure('public.complete_user_account_session_revocation(uuid,uuid)') IS NULL
       OR to_regclass('public.identity_session_revocation_outbox') IS NULL
       OR to_regclass('public.user_account_session_revocation_outbox') IS NULL
       OR to_regclass('public.web_sessions') IS NULL THEN
      RAISE EXCEPTION 'Session-revocation executor prerequisites are missing';
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = 'infinyx_session_revocation_executor'
    ) THEN
      RAISE EXCEPTION 'Session-revocation executor role already exists; refusing unknown privileges';
    END IF;

    IF EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
       WHERE p.oid IN (
         'public.complete_identity_session_revocation(uuid,uuid)'::regprocedure,
         'public.complete_user_account_session_revocation(uuid,uuid)'::regprocedure
       )
         AND p.proowner <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper
    ) THEN
      RAISE EXCEPTION 'Migration identity must own both session-revocation functions before ownership transfer';
    END IF;
  END;
  $preflight$;

  CREATE ROLE infinyx_session_revocation_executor
    NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOREPLICATION NOBYPASSRLS;

  GRANT USAGE ON SCHEMA public
    TO infinyx_session_revocation_executor;

  GRANT SELECT (outbox_id, user_id, completed_at, requested_at, attempts)
    ON public.identity_session_revocation_outbox
    TO infinyx_session_revocation_executor;
  GRANT UPDATE (completed_at, attempts, last_error_code)
    ON public.identity_session_revocation_outbox
    TO infinyx_session_revocation_executor;

  GRANT SELECT (outbox_id, user_id, completed_at, requested_at, attempts)
    ON public.user_account_session_revocation_outbox
    TO infinyx_session_revocation_executor;
  GRANT UPDATE (completed_at, attempts, last_error_code)
    ON public.user_account_session_revocation_outbox
    TO infinyx_session_revocation_executor;

  GRANT SELECT (user_id, revoked_at)
    ON public.web_sessions
    TO infinyx_session_revocation_executor;
  GRANT UPDATE (revoked_at)
    ON public.web_sessions
    TO infinyx_session_revocation_executor;

  -- PostgreSQL requires the migration identity to be able to SET ROLE to
  -- the new owner during ownership transfer. Keep this membership temporary.
  GRANT infinyx_session_revocation_executor TO CURRENT_USER
    WITH SET TRUE, INHERIT FALSE;

  -- The new owner must have CREATE on the containing schema during transfer.
  GRANT CREATE ON SCHEMA public
    TO infinyx_session_revocation_executor;

  ALTER FUNCTION public.complete_identity_session_revocation(uuid, uuid)
    OWNER TO infinyx_session_revocation_executor;
  ALTER FUNCTION public.complete_user_account_session_revocation(uuid, uuid)
    OWNER TO infinyx_session_revocation_executor;

  -- After ownership transfer the migration login is no longer the function
  -- owner. Perform ACL and comment changes as the new owner, then return to
  -- the migration identity before removing its temporary SET ROLE membership.
  SET ROLE infinyx_session_revocation_executor;

  REVOKE CREATE ON SCHEMA public
    FROM infinyx_session_revocation_executor;

  REVOKE ALL ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)
    FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.complete_user_account_session_revocation(uuid, uuid)
    FROM PUBLIC;

  DO $runtime_acl$
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app') THEN
      REVOKE ALL ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)
        FROM infinyx_app;
      REVOKE ALL ON FUNCTION public.complete_user_account_session_revocation(uuid, uuid)
        FROM infinyx_app;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_runtime') THEN
      REVOKE ALL ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)
        FROM rinovyx_runtime;
      REVOKE ALL ON FUNCTION public.complete_user_account_session_revocation(uuid, uuid)
        FROM rinovyx_runtime;
    END IF;
  END;
  $runtime_acl$;

  COMMENT ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)
    IS 'Worker-only SECURITY DEFINER completion routine. Owned by infinyx_session_revocation_executor; not executable by the shared application role.';
  COMMENT ON FUNCTION public.complete_user_account_session_revocation(uuid, uuid)
    IS 'Worker-only SECURITY DEFINER completion routine. Owned by infinyx_session_revocation_executor; not executable by the shared application role.';

  RESET ROLE;

  REVOKE SET OPTION FOR infinyx_session_revocation_executor
    FROM CURRENT_USER;
  REVOKE infinyx_session_revocation_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 201 is forward-only: session-revocation completion must remain isolated from the general application role.');
};
