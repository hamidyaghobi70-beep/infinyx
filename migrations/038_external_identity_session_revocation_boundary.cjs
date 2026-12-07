exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE public.users
      ADD COLUMN session_security_generation integer NOT NULL DEFAULT 1,
      ADD CONSTRAINT users_session_security_generation_check CHECK (session_security_generation >= 1);

    ALTER TABLE public.web_sessions
      ADD COLUMN identity_lifecycle_version integer,
      ADD COLUMN user_session_security_generation integer;

    DO $preflight$
    BEGIN
      IF EXISTS (
        SELECT 1
          FROM public.web_sessions s
          LEFT JOIN public.user_external_identities i
            ON i.user_id = s.user_id
           AND i.issuer = s.issuer
           AND i.subject = s.subject
          LEFT JOIN public.user_external_identity_lifecycle l
            ON l.identity_id = i.identity_id
         WHERE l.version IS NULL
      ) THEN
        RAISE EXCEPTION 'Cannot bind existing web sessions to an external identity lifecycle version';
      END IF;
    END;
    $preflight$;

    -- Existing sessions predate lifecycle-version binding. Revoke them and
    -- assign generation zero, which can never match a live user's generation.
    UPDATE public.web_sessions
       SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
           refresh_attempt_id = NULL;

    UPDATE public.web_sessions s
       SET identity_lifecycle_version = l.version,
           user_session_security_generation = 0
      FROM public.user_external_identities i
      JOIN public.user_external_identity_lifecycle l
        ON l.identity_id = i.identity_id
     WHERE i.user_id = s.user_id
       AND i.issuer = s.issuer
       AND i.subject = s.subject;

    ALTER TABLE public.web_sessions
      ALTER COLUMN identity_lifecycle_version SET NOT NULL,
      ALTER COLUMN user_session_security_generation SET NOT NULL,
      ADD CONSTRAINT web_sessions_identity_lifecycle_version_check
        CHECK (identity_lifecycle_version >= 1),
      ADD CONSTRAINT web_sessions_user_session_security_generation_check
        CHECK (user_session_security_generation >= 0);

    CREATE FUNCTION public.lock_active_external_identity_lifecycle(
      p_user_id uuid,
      p_issuer text,
      p_subject text
    )
    RETURNS TABLE(identity_id uuid, version integer, session_security_generation integer)
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      locked_identity_id uuid;
      locked_version integer;
      locked_generation integer;
    BEGIN
      SELECT external_identity.identity_id, lifecycle.version
        INTO locked_identity_id, locked_version
        FROM public.user_external_identities AS external_identity
        INNER JOIN public.user_external_identity_lifecycle AS lifecycle
          ON lifecycle.identity_id = external_identity.identity_id
       WHERE external_identity.user_id = p_user_id
         AND external_identity.issuer = p_issuer
         AND external_identity.subject = p_subject
         AND lifecycle.status = 'active'
       FOR SHARE OF lifecycle;

      IF NOT FOUND THEN
        RETURN;
      END IF;

      -- Keep the lock order lifecycle -> user inside this SECURITY DEFINER
      -- boundary. The application role never receives direct helper access.
      locked_generation := public.lock_user_session_security(p_user_id, locked_identity_id);
      RETURN QUERY SELECT locked_identity_id, locked_version, locked_generation;
    END;
    $function$;

    CREATE FUNCTION public.user_session_security_generation_matches(
      p_user_id uuid,
      p_generation integer
    )
    RETURNS boolean
    LANGUAGE sql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
      SELECT EXISTS (
        SELECT 1 FROM public.users
         WHERE id = p_user_id
           AND session_security_generation = p_generation
      )
    $function$;

    CREATE FUNCTION public.lock_user_session_security(
      p_user_id uuid,
      p_identity_id uuid
    )
    RETURNS integer
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      identity_user_id uuid;
      current_generation integer;
    BEGIN
      SELECT user_id INTO identity_user_id
        FROM public.user_external_identities
       WHERE identity_id = p_identity_id;

      IF identity_user_id IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'Identity does not belong to the requested user';
      END IF;

      SELECT session_security_generation INTO current_generation
        FROM public.users
       WHERE id = p_user_id
       FOR UPDATE;

      IF current_generation IS NULL THEN
        RAISE EXCEPTION 'User session security principal does not exist';
      END IF;

      RETURN current_generation;
    END;
    $function$;

    CREATE FUNCTION public.lock_user_before_external_identity_lifecycle_transition()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      target_user_id uuid;
    BEGIN
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        SELECT user_id INTO target_user_id
          FROM public.user_external_identities
         WHERE identity_id = NEW.identity_id;

        PERFORM public.lock_user_session_security(target_user_id, NEW.identity_id);
        UPDATE public.users
           SET session_security_generation = session_security_generation + 1
         WHERE id = target_user_id;
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER zz_user_external_identity_lifecycle_session_lock
      BEFORE UPDATE OF status ON public.user_external_identity_lifecycle
      FOR EACH ROW
      WHEN (OLD.status IS DISTINCT FROM NEW.status)
      EXECUTE FUNCTION public.lock_user_before_external_identity_lifecycle_transition();

    CREATE FUNCTION public.revoke_user_sessions_after_external_identity_lifecycle_transition()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      target_user_id uuid;
    BEGIN
      SELECT user_id INTO target_user_id
        FROM public.user_external_identities
       WHERE identity_id = NEW.identity_id;

      UPDATE public.web_sessions
         SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
             refresh_attempt_id = NULL
       WHERE user_id = target_user_id
         AND (revoked_at IS NULL OR refresh_attempt_id IS NOT NULL);

      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER user_external_identity_lifecycle_revoke_sessions
      AFTER UPDATE OF status ON public.user_external_identity_lifecycle
      FOR EACH ROW
      WHEN (OLD.status IS DISTINCT FROM NEW.status)
      EXECUTE FUNCTION public.revoke_user_sessions_after_external_identity_lifecycle_transition();

    REVOKE ALL ON FUNCTION public.user_session_security_generation_matches(uuid, integer) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.lock_active_external_identity_lifecycle(uuid, text, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.lock_user_session_security(uuid, uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.lock_user_before_external_identity_lifecycle_transition() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.revoke_user_sessions_after_external_identity_lifecycle_transition() FROM PUBLIC;

    DO $privileges$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app') THEN
        GRANT EXECUTE ON FUNCTION public.user_session_security_generation_matches(uuid, integer) TO infinyx_app;
        GRANT EXECUTE ON FUNCTION public.lock_active_external_identity_lifecycle(uuid, text, text) TO infinyx_app;
      END IF;
    END;
    $privileges$;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      RAISE EXCEPTION 'Migration 038 is a forward-only security boundary; rolling it back could invalidate session-revocation guarantees';
    END;
    $preflight$;
  `);
};
