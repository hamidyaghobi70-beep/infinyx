exports.shorthands = undefined;

/**
 * Lock a tenant member only for an authenticated active owner/admin.
 * The app role receives function execution, never direct membership table reads.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.infinyx_lock_managed_tenant_membership(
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
         FOR UPDATE OF target;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.infinyx_lock_managed_tenant_membership(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.infinyx_lock_managed_tenant_membership(text, uuid) TO infinyx_app;
    COMMENT ON FUNCTION public.infinyx_lock_managed_tenant_membership(text, uuid)
      IS 'Locks a target tenant membership only for an active owner/admin bound to the transaction tenant and authenticated user context.';
  `);
};

exports.down = () => {
  throw new Error('Migration 089 is forward-only to preserve tenant membership least-privilege access.');
};
