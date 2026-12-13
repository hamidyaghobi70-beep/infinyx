exports.shorthands = undefined;

/**
 * Exposes only the active-membership snapshot needed by tenant authorization.
 * The runtime role receives function execution, not direct table privileges.
 * The function binds its lookup to the transaction-local tenant context and
 * locks the matching membership row against concurrent lifecycle changes.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_lock_active_tenant_membership(
      requested_tenant_id text,
      requested_internal_user_id uuid
    )
    RETURNS TABLE (
      membership_id text,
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
         OR requested_internal_user_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
        RAISE EXCEPTION 'Tenant membership context mismatch' USING ERRCODE = '42501';
      END IF;

      RETURN QUERY
        SELECT membership.membership_id::text,
               membership.role::text,
               membership.generation,
               membership.version
          FROM public.tenant_memberships AS membership
         WHERE membership.tenant_id = requested_tenant_id
           AND membership.internal_user_id = requested_internal_user_id
           AND membership.status = 'active'
         ORDER BY membership.generation DESC
         LIMIT 1
         FOR SHARE OF membership;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_lock_active_tenant_membership(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_lock_active_tenant_membership(text, uuid) TO infinyx_app;

    COMMENT ON FUNCTION public.rinovyx_lock_active_tenant_membership(text, uuid)
      IS 'Returns and locks only the authenticated user active membership for the transaction-bound tenant; runtime role receives no direct tenant_memberships table access.';
  `);
};

exports.down = () => {
  throw new Error('Migration 086 is forward-only because tenant authorization depends on the narrowly scoped membership-lock function.');
};
