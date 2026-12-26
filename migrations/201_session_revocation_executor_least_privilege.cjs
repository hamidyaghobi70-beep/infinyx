exports.shorthands = undefined;

/**
 * Moves the two database-owned session-revocation completion routines away
 * from the privileged migration login and out of the shared application
 * privilege group. A dedicated login worker can read only pending outbox
 * metadata and invoke narrow SECURITY DEFINER routines; it cannot access
 * web sessions or mutate completion state directly. No password is set here.
 *
 * The executor receives only the columns required to lock and complete the
 * revocation outbox rows and mark matching web sessions revoked. It receives
 * no table-wide SELECT/UPDATE, no RLS bypass, and no schema CREATE privilege
 * after ownership transfer.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  DECLARE
    uuid_type_oid oid;
  BEGIN
    SELECT t.oid
      INTO STRICT uuid_type_oid
      FROM pg_catalog.pg_type t
      JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'pg_catalog'
       AND t.typname = 'uuid';

    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname = 'complete_identity_session_revocation'
         AND p.pronargs = 2
         AND p.proargtypes[0] = uuid_type_oid
         AND p.proargtypes[1] = uuid_type_oid
    ) OR NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname = 'complete_user_account_session_revocation'
         AND p.pronargs = 2
         AND p.proargtypes[0] = uuid_type_oid
         AND p.proargtypes[1] = uuid_type_oid
    ) OR to_regclass('public.identity_session_revocation_outbox') IS NULL
      OR to_regclass('public.user_account_session_revocation_outbox') IS NULL
      OR to_regclass('public.web_sessions') IS NULL THEN
      RAISE EXCEPTION 'Session-revocation executor prerequisites are missing';
    END IF;

    IF EXISTS (
      SELECT 1
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname IN (
           'complete_identity_session_revocation',
           'complete_user_account_session_revocation'
         )
         AND p.pronargs = 2
         AND p.proargtypes[0] = uuid_type_oid
         AND p.proargtypes[1] = uuid_type_oid
         AND p.proowner <> (
           SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = current_user
         )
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

  CREATE ROLE infinyx_session_revocation_worker
    LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;

  GRANT USAGE ON SCHEMA public
    TO infinyx_session_revocation_worker;

  GRANT SELECT (outbox_id, user_id, completed_at, requested_at, attempts)
    ON public.identity_session_revocation_outbox
    TO infinyx_session_revocation_worker;
  GRANT SELECT (outbox_id, user_id, completed_at, requested_at, attempts)
    ON public.user_account_session_revocation_outbox
    TO infinyx_session_revocation_worker;

  CREATE FUNCTION public.record_identity_session_revocation_failure(
    p_outbox_id uuid, p_user_id uuid
  )
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF p_outbox_id IS NULL OR p_user_id IS NULL THEN
      RAISE EXCEPTION 'Invalid identity session revocation retry request'
        USING ERRCODE = '22023';
    END IF;
    UPDATE public.identity_session_revocation_outbox
       SET attempts = attempts + 1,
           last_error_code = 'completion_failed'
     WHERE outbox_id = p_outbox_id
       AND user_id = p_user_id
       AND completed_at IS NULL
       AND attempts < 8;
    RETURN FOUND;
  END;
  $function$;

  CREATE FUNCTION public.record_user_account_session_revocation_failure(
    p_outbox_id uuid, p_user_id uuid
  )
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF p_outbox_id IS NULL OR p_user_id IS NULL THEN
      RAISE EXCEPTION 'Invalid account session revocation retry request'
        USING ERRCODE = '22023';
    END IF;
    UPDATE public.user_account_session_revocation_outbox
       SET attempts = attempts + 1,
           last_error_code = 'completion_failed'
     WHERE outbox_id = p_outbox_id
       AND user_id = p_user_id
       AND completed_at IS NULL
       AND attempts < 8;
    RETURN FOUND;
  END;
  $function$;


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

  ALTER FUNCTION public.record_identity_session_revocation_failure(uuid, uuid)
    OWNER TO infinyx_session_revocation_executor;
  ALTER FUNCTION public.record_user_account_session_revocation_failure(uuid, uuid)
    OWNER TO infinyx_session_revocation_executor;

  -- Complete ACL changes as the new function owner. PostgreSQL restricts
  -- REVOKE/COMMENT on these routines to their current owner.
  SET ROLE infinyx_session_revocation_executor;

  REVOKE ALL ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)
    FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.complete_user_account_session_revocation(uuid, uuid)
    FROM PUBLIC;

  REVOKE ALL ON FUNCTION public.record_identity_session_revocation_failure(uuid, uuid)
    FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.record_user_account_session_revocation_failure(uuid, uuid)
    FROM PUBLIC;

  DO $runtime_acl$
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app') THEN
      REVOKE ALL ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)
        FROM infinyx_app;
      REVOKE ALL ON FUNCTION public.complete_user_account_session_revocation(uuid, uuid)
        FROM infinyx_app;
      REVOKE ALL ON FUNCTION public.record_identity_session_revocation_failure(uuid, uuid)
        FROM infinyx_app;
      REVOKE ALL ON FUNCTION public.record_user_account_session_revocation_failure(uuid, uuid)
        FROM infinyx_app;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rinovyx_runtime') THEN
      REVOKE ALL ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)
        FROM rinovyx_runtime;
      REVOKE ALL ON FUNCTION public.complete_user_account_session_revocation(uuid, uuid)
        FROM rinovyx_runtime;
      REVOKE ALL ON FUNCTION public.record_identity_session_revocation_failure(uuid, uuid)
        FROM rinovyx_runtime;
      REVOKE ALL ON FUNCTION public.record_user_account_session_revocation_failure(uuid, uuid)
        FROM rinovyx_runtime;
    END IF;

    GRANT EXECUTE ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)
      TO infinyx_session_revocation_worker;
    GRANT EXECUTE ON FUNCTION public.complete_user_account_session_revocation(uuid, uuid)
      TO infinyx_session_revocation_worker;
    GRANT EXECUTE ON FUNCTION public.record_identity_session_revocation_failure(uuid, uuid)
      TO infinyx_session_revocation_worker;
    GRANT EXECUTE ON FUNCTION public.record_user_account_session_revocation_failure(uuid, uuid)
      TO infinyx_session_revocation_worker;
  END;
  $runtime_acl$;

  COMMENT ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)
    IS 'Worker-only SECURITY DEFINER completion routine. Owned by infinyx_session_revocation_executor; not executable by the shared application role.';
  COMMENT ON FUNCTION public.complete_user_account_session_revocation(uuid, uuid)
    IS 'Worker-only SECURITY DEFINER completion routine. Owned by infinyx_session_revocation_executor; not executable by the shared application role.';

  COMMENT ON FUNCTION public.record_identity_session_revocation_failure(uuid, uuid)
    IS 'Worker-only SECURITY DEFINER retry metadata routine. Records a generic bounded failure code without granting the worker direct outbox UPDATE.';
  COMMENT ON FUNCTION public.record_user_account_session_revocation_failure(uuid, uuid)
    IS 'Worker-only SECURITY DEFINER retry metadata routine. Records a generic bounded failure code without granting the worker direct outbox UPDATE.';

  RESET ROLE;

  -- The migration identity granted CREATE and must revoke that grant itself.
  REVOKE CREATE ON SCHEMA public
    FROM infinyx_session_revocation_executor;

  -- Remove the temporary owner membership only after leaving SET ROLE.
  REVOKE SET OPTION FOR infinyx_session_revocation_executor
    FROM CURRENT_USER;
  REVOKE infinyx_session_revocation_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 201 is forward-only: session-revocation completion must remain isolated from the general application role.');
};
