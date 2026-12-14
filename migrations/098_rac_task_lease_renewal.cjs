exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.rac_task_events
      DROP CONSTRAINT rac_task_events_event_type_check,
      ADD CONSTRAINT rac_task_events_event_type_check CHECK (event_type IN (
        'enqueued','leased','lease_renewed','started','lease_requeued','retry_scheduled',
        'cancel_requested','succeeded','failed','cancelled','dead_letter',
        'reconciliation_required'
      ));

    CREATE OR REPLACE FUNCTION public.guard_rac_task_update()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF NEW.task_id IS DISTINCT FROM OLD.task_id
         OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
         OR NEW.task_type IS DISTINCT FROM OLD.task_type
         OR NEW.input_ref IS DISTINCT FROM OLD.input_ref
         OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
         OR NEW.payload_version IS DISTINCT FROM OLD.payload_version
         OR NEW.max_attempts IS DISTINCT FROM OLD.max_attempts
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'RAC task identity is immutable' USING ERRCODE = '23514';
      END IF;

      IF NEW.version <> OLD.version + 1
         OR NEW.attempt_count < OLD.attempt_count
         OR NEW.attempt_count > NEW.max_attempts THEN
        RAISE EXCEPTION 'RAC task version or attempt counter is invalid' USING ERRCODE = '23514';
      END IF;

      IF OLD.status IN ('succeeded','failed','cancelled','dead_letter','reconciliation_required') THEN
        RAISE EXCEPTION 'RAC task is terminal or requires reconciliation' USING ERRCODE = '23514';
      END IF;

      IF NOT (
        (OLD.status IN ('queued','retry_wait') AND NEW.status IN ('leased','cancelled'))
        OR (OLD.status = 'leased' AND NEW.status IN ('running','queued','cancel_requested'))
        OR (OLD.status = 'running' AND NEW.status IN ('succeeded','retry_wait','failed','dead_letter','cancel_requested','reconciliation_required'))
        OR (OLD.status = 'cancel_requested' AND NEW.status IN ('cancelled','reconciliation_required'))
        OR (OLD.status = NEW.status AND OLD.status IN ('leased','running','cancel_requested'))
      ) THEN
        RAISE EXCEPTION 'Invalid RAC task state transition' USING ERRCODE = '23514';
      END IF;

      IF NEW.attempt_count <> OLD.attempt_count
         AND NOT (OLD.status = 'leased' AND NEW.status = 'running'
                  AND NEW.attempt_count = OLD.attempt_count + 1) THEN
        RAISE EXCEPTION 'RAC task attempts may increment only when execution starts' USING ERRCODE = '23514';
      END IF;

      IF OLD.status IN ('leased','running','cancel_requested')
         AND NEW.status IN ('leased','running','cancel_requested')
         AND (NEW.worker_id IS DISTINCT FROM OLD.worker_id
              OR NEW.lease_token IS DISTINCT FROM OLD.lease_token) THEN
        RAISE EXCEPTION 'RAC task worker and fencing token are immutable while a lease is active' USING ERRCODE = '23514';
      END IF;

      IF OLD.status IN ('leased','running','cancel_requested')
         AND NEW.status = OLD.status
         AND NEW.lease_expires_at IS NOT DISTINCT FROM OLD.lease_expires_at THEN
        RAISE EXCEPTION 'Same-state RAC task updates must renew an active lease' USING ERRCODE = '23514';
      END IF;

      IF OLD.status IN ('leased','running','cancel_requested')
         AND NEW.status = OLD.status
         AND NEW.lease_expires_at IS DISTINCT FROM OLD.lease_expires_at
         AND (OLD.lease_expires_at <= clock_timestamp()
              OR NEW.lease_expires_at <= OLD.lease_expires_at
              OR NEW.lease_expires_at > clock_timestamp() + interval '15 minutes'
              OR NEW.attempt_count <> OLD.attempt_count
              OR NEW.available_at IS DISTINCT FROM OLD.available_at
              OR NEW.last_error_code IS DISTINCT FROM OLD.last_error_code) THEN
        RAISE EXCEPTION 'RAC task lease renewal is outside its bounded fencing rules' USING ERRCODE = '23514';
      END IF;

      IF OLD.status IN ('queued','retry_wait')
         AND NEW.status = 'leased'
         AND (NEW.lease_expires_at <= clock_timestamp()
              OR NEW.lease_token IS NULL OR NEW.worker_id IS NULL) THEN
        RAISE EXCEPTION 'RAC task claim requires a fresh lease' USING ERRCODE = '23514';
      END IF;

      IF NEW.status = 'reconciliation_required'
         AND OLD.lease_expires_at > clock_timestamp() THEN
        RAISE EXCEPTION 'RAC task reconciliation is reserved for expired execution leases' USING ERRCODE = '23514';
      END IF;

      IF OLD.status IN ('leased','running','cancel_requested')
         AND OLD.lease_expires_at <= clock_timestamp()
         AND NEW.status NOT IN ('reconciliation_required','queued') THEN
        RAISE EXCEPTION 'Expired RAC task lease cannot authorize a worker transition' USING ERRCODE = '23514';
      END IF;

      NEW.updated_at := clock_timestamp();
      RETURN NEW;
    END;
    $function$;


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
        IF NEW.status = OLD.status
           AND NEW.status IN ('leased','running','cancel_requested')
           AND NEW.lease_expires_at IS DISTINCT FROM OLD.lease_expires_at THEN
          event_kind := 'lease_renewed';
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
      ELSIF event_kind = 'lease_renewed' AND event_worker_id IS NOT NULL THEN
        event_actor_type := 'worker';
        event_actor_id := event_worker_id;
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


  `);
};

exports.down = () => {
  throw new Error('Migration 098 is forward-only: removing bounded lease renewal would invalidate worker fencing history.');
};
