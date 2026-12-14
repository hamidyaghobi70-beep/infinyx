exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`

    CREATE OR REPLACE FUNCTION public.record_rac_task_event()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      event_kind text;
      event_actor_type text;
      event_actor_id text;
      event_error_code text;
      event_worker_id text;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        event_kind := 'enqueued';
      ELSE
        event_kind := CASE NEW.status
          WHEN 'leased' THEN 'leased'
          WHEN 'running' THEN 'started'
          WHEN 'queued' THEN 'lease_requeued'
          WHEN 'retry_wait' THEN 'retry_scheduled'
          WHEN 'cancel_requested' THEN 'cancel_requested'
          WHEN 'succeeded' THEN 'succeeded'
          WHEN 'failed' THEN 'failed'
          WHEN 'cancelled' THEN 'cancelled'
          WHEN 'dead_letter' THEN 'dead_letter'
          WHEN 'reconciliation_required' THEN 'reconciliation_required'
          ELSE NULL
        END;
      END IF;

      IF event_kind IS NULL THEN
        RAISE EXCEPTION 'Unsupported RAC task event transition' USING ERRCODE = '23514';
      END IF;

      IF TG_OP = 'UPDATE' THEN
        event_worker_id := COALESCE(NEW.worker_id, OLD.worker_id);
      ELSE
        event_worker_id := NEW.worker_id;
      END IF;

      IF event_kind IN ('lease_requeued','reconciliation_required') THEN
        event_actor_type := 'system';
        event_actor_id := 'core';
      ELSIF NULLIF(current_setting('app.user_id', true), '') IS NOT NULL THEN
        event_actor_type := 'user';
        event_actor_id := current_setting('app.user_id', true);
      ELSIF event_worker_id IS NOT NULL THEN
        event_actor_type := 'worker';
        event_actor_id := event_worker_id;
      ELSE
        event_actor_type := 'system';
        event_actor_id := 'core';
      END IF;

      event_error_code := NEW.last_error_code;

      INSERT INTO public.rac_task_events
        (tenant_id, task_id, task_version, event_type, actor_type, actor_id, error_code)
      VALUES
        (NEW.tenant_id, NEW.task_id, NEW.version, event_kind,
         event_actor_type, event_actor_id, event_error_code);

      RETURN NEW;
    END;
    $function$;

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
