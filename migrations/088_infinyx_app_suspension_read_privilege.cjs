exports.shorthands = undefined;

/**
 * Read only the active suspension for the transaction-bound tenant. The app
 * role never receives direct access to the suspension table.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.infinyx_get_active_merchant_suspension(
      requested_tenant_id text
    )
    RETURNS TABLE (suspension_id uuid)
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF requested_tenant_id IS NULL
         OR requested_tenant_id = ''
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id
         OR NULLIF(current_setting('app.user_id', true), '') IS NULL THEN
        RAISE EXCEPTION 'Verified tenant suspension context mismatch'
          USING ERRCODE = '42501';
      END IF;

      RETURN QUERY
        SELECT suspension.suspension_id
          FROM public.rinovyx_merchant_service_suspensions suspension
         WHERE suspension.tenant_id = requested_tenant_id
           AND suspension.lifted_at IS NULL
         ORDER BY suspension.minimum_until DESC
         LIMIT 1
         FOR SHARE;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.infinyx_get_active_merchant_suspension(text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.infinyx_get_active_merchant_suspension(text) TO infinyx_app;
    COMMENT ON FUNCTION public.infinyx_get_active_merchant_suspension(text)
      IS 'Returns only the active suspension identifier for the transaction-bound tenant; application role has no direct table access.';
  `);
};

exports.down = () => {
  throw new Error('Migration 088 is forward-only to preserve the least-privilege suspension lookup boundary.');
};
