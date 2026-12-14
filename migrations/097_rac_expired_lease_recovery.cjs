exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.recover_expired_rac_tasks_for_current_tenant(
      p_batch_size integer
    )
    RETURNS integer
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      recovered_count integer;
    BEGIN
      IF current_setting('app.tenant_id', true) IS NULL
         OR current_setting('app.tenant_id', true) = '' THEN
        RAISE EXCEPTION 'RAC recovery tenant context is required' USING ERRCODE = '42501';
      END IF;
      IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'RAC recovery batch size is outside permitted bounds' USING ERRCODE = '22023';
      END IF;

      WITH expired AS (
        SELECT t.task_id, t.status, t.attempt_count
          FROM public.rac_tasks AS t
         WHERE t.tenant_id = current_setting('app.tenant_id', true)
           AND t.status IN ('leased','running','cancel_requested')
           AND t.lease_expires_at <= clock_timestamp()
         ORDER BY t.lease_expires_at, t.created_at
         LIMIT p_batch_size
         FOR UPDATE SKIP LOCKED
      ),
      recovered AS (
        UPDATE public.rac_tasks AS t
           SET status = CASE
                 WHEN e.status = 'leased' THEN 'queued'
                 ELSE 'reconciliation_required'
               END,
               version = t.version + 1,
               available_at = CASE
                 WHEN e.status = 'leased' THEN
                   GREATEST(
                     t.available_at,
                     clock_timestamp() + make_interval(
                       secs => LEAST(
                         3600.0::double precision,
                         15.0::double precision * power(
                           2.0::double precision,
                           LEAST(GREATEST(e.attempt_count, 0), 8)::double precision
                         )
                       )
                     )
                   )
                 ELSE t.available_at
               END,
               worker_id = NULL,
               lease_token = NULL,
               lease_expires_at = NULL,
               last_error_code = CASE
                 WHEN e.status = 'leased' THEN 'LEASE_EXPIRED_BEFORE_START'
                 ELSE 'LEASE_EXPIRED_DURING_EXECUTION'
               END
          FROM expired AS e
         WHERE t.tenant_id = current_setting('app.tenant_id', true)
           AND t.task_id = e.task_id
           AND t.status = e.status
           AND t.lease_expires_at <= clock_timestamp()
        RETURNING t.task_id
      )
      SELECT count(*)::integer INTO recovered_count FROM recovered;

      RETURN recovered_count;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.recover_expired_rac_tasks_for_current_tenant(integer) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.recover_expired_rac_tasks_for_current_tenant(integer) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 097 is forward-only: lease recovery history must not be silently removed.');
};
