exports.shorthands = undefined;

/**
 * The runtime role must not receive direct SELECT/UPDATE access to membership
 * rows. Resolve and lock only the verified principal's active membership
 * through a narrow SECURITY DEFINER function.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.infinyx_get_active_tenant_membership(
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
          FROM public.tenant_memberships membership
         WHERE membership.tenant_id = requested_tenant_id
           AND membership.internal_user_id = requested_internal_user_id
           AND membership.status = 'active'
         ORDER BY membership.generation DESC
         LIMIT 1
         FOR SHARE;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.infinyx_get_active_tenant_membership(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.infinyx_get_active_tenant_membership(text, uuid) TO infinyx_app;

    COMMENT ON FUNCTION public.infinyx_get_active_tenant_membership(text, uuid)
      IS 'Returns and locks only the active membership for the verified app.user_id and app.tenant_id context; runtime role has no direct membership table access.';
  `);
};

exports.down = () => {
  throw new Error('Migration 086 is forward-only to preserve the least-privilege membership lookup boundary.');
};
