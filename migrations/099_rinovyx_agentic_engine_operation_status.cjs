exports.shorthands = undefined;

/**
 * Read-only tenant-scoped status lookup for public agentic API recovery.
 * Does not expose request payloads, results, idempotency keys, or other tenants.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_agentic_engine_get_status(
      requested_tenant_id text,
      requested_operation_id varchar(200)
    ) RETURNS TABLE(operation_id varchar(200), state varchar(32), updated_at timestamptz)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF requested_tenant_id IS NULL OR
         current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_operation_id IS NULL OR
         length(trim(requested_operation_id)) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION 'Agentic operation status authorization invalid' USING ERRCODE = '42501';
      END IF;

      RETURN QUERY
        SELECT operation.operation_id, operation.state, operation.updated_at
          FROM public.rinovyx_agentic_engine_operations AS operation
         WHERE operation.tenant_id = requested_tenant_id
           AND operation.operation_id = requested_operation_id;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_get_status(text,varchar) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_get_status(text,varchar) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 099 is forward-only to preserve operation recovery evidence.');
};
