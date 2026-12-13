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

exports.down = (pgm) => {
  pgm.sql(`
    DROP FUNCTION public.infinyx_get_current_tenant_membership(text, uuid);
    DROP POLICY tenant_memberships_user_directory_select ON tenant_memberships;
    CREATE POLICY tenant_memberships_user_directory_select
      ON tenant_memberships
      FOR SELECT
      USING (
        status = 'active'
        AND internal_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      );
  `);
};
