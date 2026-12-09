exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.rinovyx_commission_suspension_outbox
      ADD COLUMN lease_token uuid;

    ALTER TABLE public.rinovyx_commission_suspension_outbox
      ADD CONSTRAINT rinovyx_commission_suspension_outbox_lease_token_check
      CHECK (
        (state = 'processing'
          AND locked_by IS NOT NULL
          AND locked_until IS NOT NULL
          AND lease_token IS NOT NULL)
        OR
        (state <> 'processing'
          AND locked_by IS NULL
          AND locked_until IS NULL
          AND lease_token IS NULL)
      ) NOT VALID;

    ALTER TABLE public.rinovyx_commission_suspension_outbox
      VALIDATE CONSTRAINT rinovyx_commission_suspension_outbox_lease_token_check;

    CREATE OR REPLACE FUNCTION public.guard_rinovyx_commission_suspension_outbox_update()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF NEW.job_id IS DISTINCT FROM OLD.job_id
         OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
         OR NEW.receipt_id IS DISTINCT FROM OLD.receipt_id
         OR NEW.job_type IS DISTINCT FROM OLD.job_type
         OR NEW.due_at IS DISTINCT FROM OLD.due_at
         OR NEW.max_attempts IS DISTINCT FROM OLD.max_attempts
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'Commission suspension outbox job identity is immutable'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.attempt_count < OLD.attempt_count
         OR NEW.attempt_count > NEW.max_attempts THEN
        RAISE EXCEPTION 'Commission suspension outbox attempt count is outside its permitted range'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.next_attempt_at < NEW.due_at THEN
        RAISE EXCEPTION 'Commission suspension outbox next attempt cannot precede its due time'
          USING ERRCODE = '23514';
      END IF;

      IF OLD.state = 'pending' AND NEW.state = 'processing' THEN
        IF NEW.attempt_count <> OLD.attempt_count + 1
           OR OLD.attempt_count >= OLD.max_attempts
           OR NEW.lease_token IS NULL
           OR NEW.locked_by IS NULL
           OR NEW.locked_until IS NULL
           OR NEW.locked_until <= clock_timestamp() THEN
          RAISE EXCEPTION 'Outbox claim requires an available attempt and a fresh finite lease'
            USING ERRCODE = '23514';
        END IF;
      ELSIF OLD.state = 'pending' AND NEW.state IN ('cancelled', 'dead_letter') THEN
        IF NEW.attempt_count <> OLD.attempt_count
           OR (NEW.state = 'dead_letter' AND OLD.attempt_count < OLD.max_attempts) THEN
          RAISE EXCEPTION 'Invalid pending outbox terminal transition'
            USING ERRCODE = '23514';
        END IF;
      ELSIF OLD.state = 'processing' AND NEW.state = 'processing' THEN
        IF OLD.locked_until <= clock_timestamp()
           OR NEW.attempt_count <> OLD.attempt_count
           OR NEW.locked_by IS DISTINCT FROM OLD.locked_by
           OR NEW.lease_token IS DISTINCT FROM OLD.lease_token
           OR NEW.locked_until <= OLD.locked_until THEN
          RAISE EXCEPTION 'Outbox lease renewal requires the current unexpired lease'
            USING ERRCODE = '23514';
        END IF;
      ELSIF OLD.state = 'processing' AND NEW.state IN ('pending', 'completed', 'cancelled', 'dead_letter') THEN
        IF OLD.locked_until <= clock_timestamp()
           OR NEW.attempt_count <> OLD.attempt_count
           OR NEW.locked_by IS NOT NULL
           OR NEW.locked_until IS NOT NULL
           OR NEW.lease_token IS NOT NULL THEN
          RAISE EXCEPTION 'Outbox transition requires the current unexpired lease and lease release'
            USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.state IS DISTINCT FROM OLD.state THEN
        RAISE EXCEPTION 'Invalid commission suspension outbox state transition'
          USING ERRCODE = '23514';
      ELSIF NEW.attempt_count <> OLD.attempt_count
         OR NEW.lease_token IS DISTINCT FROM OLD.lease_token
         OR NEW.locked_by IS DISTINCT FROM OLD.locked_by
         OR NEW.locked_until IS DISTINCT FROM OLD.locked_until THEN
        RAISE EXCEPTION 'Outbox attempt and lease fields may change only through a valid lifecycle transition'
          USING ERRCODE = '23514';
      END IF;

      NEW.updated_at := clock_timestamp();
      RETURN NEW;
    END;
    $function$;

    CREATE FUNCTION public.transition_rinovyx_commission_suspension_outbox_lease(
      p_tenant_id text,
      p_job_id uuid,
      p_worker_id text,
      p_lease_token uuid,
      p_action text,
      p_lease_seconds integer,
      p_retry_at timestamptz,
      p_error_code text
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE changed_count integer;
    BEGIN
      IF p_tenant_id IS NULL OR current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant_id THEN
        RAISE EXCEPTION 'Outbox lease tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;

      IF p_action IS NULL OR p_action NOT IN ('renew', 'retry', 'complete', 'cancel', 'dead_letter') THEN
        RAISE EXCEPTION 'Unsupported outbox lease action'
          USING ERRCODE = '22023';
      END IF;

      IF p_action = 'renew' AND (p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 3600) THEN
        RAISE EXCEPTION 'Outbox lease renewal duration is outside permitted bounds'
          USING ERRCODE = '22023';
      END IF;

      IF p_action = 'retry' AND (p_retry_at IS NULL OR p_retry_at < clock_timestamp()) THEN
        RAISE EXCEPTION 'Outbox retry time must be a future database timestamp'
          USING ERRCODE = '22023';
      END IF;

      IF p_action IN ('cancel', 'dead_letter', 'retry')
         AND (p_error_code IS NULL OR p_error_code !~ '^[a-z0-9_]{1,64}$') THEN
        RAISE EXCEPTION 'Outbox error code must be a sanitized identifier'
          USING ERRCODE = '22023';
      END IF;

      UPDATE public.rinovyx_commission_suspension_outbox
         SET state = CASE
               WHEN p_action = 'retry' THEN 'pending'
               WHEN p_action = 'complete' THEN 'completed'
               WHEN p_action = 'cancel' THEN 'cancelled'
               WHEN p_action = 'dead_letter' THEN 'dead_letter'
               ELSE 'processing'
             END,
             locked_by = CASE WHEN p_action = 'renew' THEN locked_by ELSE NULL END,
             locked_until = CASE
               WHEN p_action = 'renew' THEN clock_timestamp() + make_interval(secs => p_lease_seconds::double precision)
               ELSE NULL
             END,
             lease_token = CASE WHEN p_action = 'renew' THEN lease_token ELSE NULL END,
             next_attempt_at = CASE WHEN p_action = 'retry' THEN GREATEST(p_retry_at, due_at) ELSE next_attempt_at END,
             completed_at = CASE WHEN p_action = 'complete' THEN clock_timestamp() ELSE NULL END,
             last_error_code = CASE WHEN p_action IN ('retry', 'cancel', 'dead_letter') THEN p_error_code ELSE NULL END
       WHERE tenant_id = p_tenant_id
         AND job_id = p_job_id
         AND state = 'processing'
         AND locked_by = p_worker_id
         AND lease_token = p_lease_token
         AND locked_until > clock_timestamp()
         AND (p_action <> 'retry' OR attempt_count < max_attempts);

      GET DIAGNOSTICS changed_count = ROW_COUNT;
      RETURN changed_count = 1;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.transition_rinovyx_commission_suspension_outbox_lease(
      text, uuid, text, uuid, text, integer, timestamptz, text
    ) FROM PUBLIC, infinyx_app;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 045 is forward-only: removing lease fencing and ownership guards would weaken durable financial controls.'
  );
};
