exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    -- Resolve the current membership generation inside a narrowly scoped
    -- SECURITY DEFINER function. The application role never needs a direct
    -- table read to decide whether an older active membership is still valid.
    CREATE FUNCTION public.infinyx_get_current_tenant_membership(
      requested_tenant_id text,
      requested_internal_user_id uuid
    )
    RETURNS TABLE (
      membership_id uuid,
      role text,
      generation integer,
      version bigint
    )
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF requested_tenant_id IS NULL
         OR requested_tenant_id = ''
         OR requested_internal_user_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id
         OR current_setting('app.user_id', true) IS DISTINCT FROM requested_internal_user_id::text THEN
        RAISE EXCEPTION 'Verified tenant membership context mismatch'
          USING ERRCODE = '42501';
      END IF;

      RETURN QUERY
        SELECT membership.membership_id,
               membership.role::text,
               membership.generation,
               membership.version
          FROM public.tenant_memberships AS membership
         WHERE membership.tenant_id = requested_tenant_id
           AND membership.internal_user_id = requested_internal_user_id
           AND membership.status = 'active'
           AND membership.generation = (
             SELECT MAX(latest.generation)
               FROM public.tenant_memberships AS latest
              WHERE latest.tenant_id = requested_tenant_id
                AND latest.internal_user_id = requested_internal_user_id
           )
         ORDER BY membership.generation DESC
         LIMIT 1
         FOR SHARE;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.infinyx_get_current_tenant_membership(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.infinyx_get_current_tenant_membership(text, uuid) TO infinyx_app;
    COMMENT ON FUNCTION public.infinyx_get_current_tenant_membership(text, uuid)
      IS 'Returns and locks only the active latest membership generation for the verified app.user_id and app.tenant_id context.';

    -- Retire the earlier lookup that could select an older active row when a
    -- newer generation had already been suspended or removed.
    DO $revoke_obsolete_lookup$
    BEGIN
      IF to_regprocedure('public.infinyx_get_active_tenant_membership(text,uuid)') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.infinyx_get_active_tenant_membership(text, uuid) FROM PUBLIC, infinyx_app';
      END IF;
    END;
    $revoke_obsolete_lookup$;

    -- Keep membership lifecycle locking behind the narrow SECURITY DEFINER
    -- boundary introduced in migration 089, and reject historical generations.
    CREATE OR REPLACE FUNCTION public.infinyx_lock_managed_tenant_membership(
      requested_tenant_id text,
      requested_membership_id uuid
    )
    RETURNS TABLE (
      membership_id uuid,
      user_id uuid,
      role text,
      status text,
      generation integer,
      version bigint
    )
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      actor_user_id uuid;
    BEGIN
      IF requested_tenant_id IS NULL
         OR requested_tenant_id = ''
         OR requested_membership_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
        RAISE EXCEPTION 'Verified tenant membership context mismatch'
          USING ERRCODE = '42501';
      END IF;

      BEGIN
        actor_user_id := current_setting('app.user_id', true)::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'Verified tenant membership context mismatch'
          USING ERRCODE = '42501';
      END;

      IF actor_user_id IS NULL OR NOT EXISTS (
        SELECT 1
          FROM public.tenant_memberships actor
         WHERE actor.tenant_id = requested_tenant_id
           AND actor.internal_user_id = actor_user_id
           AND actor.status = 'active'
           AND actor.role IN ('owner', 'admin')
           AND actor.generation = (
             SELECT MAX(latest_actor.generation)
               FROM public.tenant_memberships latest_actor
              WHERE latest_actor.tenant_id = actor.tenant_id
                AND latest_actor.internal_user_id = actor.internal_user_id
           )
      ) THEN
        RAISE EXCEPTION 'Tenant membership management denied'
          USING ERRCODE = '42501';
      END IF;

      RETURN QUERY
        SELECT target.membership_id,
               target.internal_user_id,
               target.role::text,
               target.status::text,
               target.generation,
               target.version
          FROM public.tenant_memberships target
         WHERE target.tenant_id = requested_tenant_id
           AND target.membership_id = requested_membership_id
           AND target.internal_user_id IS NOT NULL
           AND target.generation = (
             SELECT MAX(latest.generation)
               FROM public.tenant_memberships latest
              WHERE latest.tenant_id = target.tenant_id
                AND latest.internal_user_id = target.internal_user_id
           )
         FOR UPDATE OF target;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.infinyx_lock_managed_tenant_membership(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.infinyx_lock_managed_tenant_membership(text, uuid) TO infinyx_app;
    COMMENT ON FUNCTION public.infinyx_lock_managed_tenant_membership(text, uuid)
      IS 'Locks only the latest target membership generation for an active latest-generation owner/admin bound to the transaction tenant and authenticated user context.';

    -- The verified user's directory policy must expose their own inactive
    -- membership history so authorization can detect a newer suspended or
    -- removed generation. The directory endpoint still returns active
    -- workspaces only; this policy does not grant writes or cross-user reads.
    DROP POLICY tenant_memberships_user_directory_select ON tenant_memberships;
    CREATE POLICY tenant_memberships_user_directory_select
      ON tenant_memberships
      FOR SELECT
      USING (
        internal_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      );
  `);
};

exports.down = () => {
  throw new Error('Migration 094 is forward-only because rolling back would restore stale membership authorization paths.');
};
