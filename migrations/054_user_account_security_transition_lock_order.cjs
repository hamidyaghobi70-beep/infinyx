exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    DO $role$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_account_security_executor') THEN
        RAISE EXCEPTION 'Account security executor role already exists; refusing to adopt unknown privileges';
      END IF;
      CREATE ROLE infinyx_account_security_executor
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    END;
    $role$;

    GRANT USAGE, CREATE ON SCHEMA public TO infinyx_account_security_executor;
    GRANT SELECT ON public.users TO infinyx_account_security_executor;
    -- SELECT FOR UPDATE requires UPDATE privilege; this function never changes this column.
    GRANT UPDATE (session_security_generation)
      ON public.users TO infinyx_account_security_executor;
    GRANT SELECT ON public.user_account_security TO infinyx_account_security_executor;
    GRANT UPDATE (status, version, updated_at, status_changed_by,
      status_change_reason, status_change_correlation_id)
      ON public.user_account_security TO infinyx_account_security_executor;

    CREATE FUNCTION public.transition_user_account_security(
      p_user_id uuid,
      p_status text,
      p_actor_user_id uuid,
      p_reason text,
      p_correlation_id uuid
    )
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_user_id IS NULL
         OR p_status NOT IN ('active', 'suspended', 'disabled')
         OR p_actor_user_id IS NULL
         OR p_reason IS NULL OR p_reason !~ '^[a-z][a-z0-9_]{0,63}$'
         OR p_correlation_id IS NULL THEN
        RAISE EXCEPTION 'Invalid account security transition request'
          USING ERRCODE = '22023';
      END IF;

      -- Global lock order: user security-generation row -> account row.
      -- Finance MFA verification follows this same order before reading account state.
      PERFORM 1
        FROM public.users AS account_user
       WHERE account_user.id = p_user_id
       FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Account security user does not exist'
          USING ERRCODE = '23503';
      END IF;

      UPDATE public.user_account_security AS account
         SET status = p_status,
             version = account.version + 1,
             updated_at = GREATEST(clock_timestamp(), account.updated_at + interval '1 microsecond'),
             status_changed_by = p_actor_user_id,
             status_change_reason = p_reason,
             status_change_correlation_id = p_correlation_id
       WHERE account.user_id = p_user_id
         AND account.status IS DISTINCT FROM p_status;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Account security transition is a no-op or target is missing'
          USING ERRCODE = '22023';
      END IF;
    END;
    $function$;

    ALTER FUNCTION public.transition_user_account_security(uuid, text, uuid, text, uuid)
      OWNER TO infinyx_account_security_executor;
    REVOKE CREATE ON SCHEMA public FROM infinyx_account_security_executor;
    REVOKE ALL ON FUNCTION public.transition_user_account_security(uuid, text, uuid, text, uuid)
      FROM PUBLIC;

    DO $privileges$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app') THEN
        REVOKE UPDATE ON public.user_account_security FROM infinyx_app;
        GRANT EXECUTE ON FUNCTION public.transition_user_account_security(uuid, text, uuid, text, uuid)
          TO infinyx_app;
      END IF;
    END;
    $privileges$;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      RAISE EXCEPTION 'Migration 054 is a forward-only security boundary; rolling it back would restore the account/finance lock inversion';
    END;
    $preflight$;
  `);
};
