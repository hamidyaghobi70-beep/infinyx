exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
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
      ELSIF OLD.state = 'processing' AND NEW.state IN ('pending', 'dead_letter')
            AND OLD.locked_until <= clock_timestamp() THEN
        IF NEW.attempt_count <> OLD.attempt_count
           OR NEW.locked_by IS NOT NULL
           OR NEW.locked_until IS NOT NULL
           OR NEW.lease_token IS NOT NULL
           OR (NEW.state = 'pending' AND NEW.next_attempt_at < clock_timestamp())
           OR (NEW.state = 'pending' AND OLD.attempt_count >= OLD.max_attempts)
           OR (NEW.state = 'dead_letter' AND OLD.attempt_count < OLD.max_attempts)
           OR (NEW.state = 'pending' AND NEW.last_error_code IS DISTINCT FROM 'lease_expired')
           OR (NEW.state = 'dead_letter' AND NEW.last_error_code IS DISTINCT FROM 'lease_expired_attempts_exhausted') THEN
          RAISE EXCEPTION 'Expired outbox lease recovery violates retry or exhaustion policy'
            USING ERRCODE = '23514';
        END IF;
      ELSIF OLD.state = 'processing' AND NEW.state IN ('processing', 'pending', 'completed', 'cancelled', 'dead_letter') THEN
        IF OLD.locked_until <= clock_timestamp()
           OR NEW.attempt_count <> OLD.attempt_count
           OR (NEW.state = 'processing' AND (
                NEW.locked_by IS DISTINCT FROM OLD.locked_by
                OR NEW.lease_token IS DISTINCT FROM OLD.lease_token
                OR NEW.locked_until <= OLD.locked_until
              ))
           OR (NEW.state <> 'processing' AND (
                NEW.locked_by IS NOT NULL
                OR NEW.locked_until IS NOT NULL
                OR NEW.lease_token IS NOT NULL
              )) THEN
          RAISE EXCEPTION 'Outbox transition requires the current unexpired lease and correct lease release'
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

    CREATE FUNCTION public.claim_rinovyx_commission_suspension_outbox(
      p_tenant_id text,
      p_worker_id text,
      p_batch_size integer,
      p_lease_seconds integer
    )
    RETURNS TABLE(job_id uuid, lease_token uuid, locked_until timestamptz, attempt_count integer)
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_tenant_id IS NULL OR current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant_id THEN
        RAISE EXCEPTION 'Outbox claim tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;
      IF p_worker_id IS NULL OR p_worker_id !~ '^[A-Za-z0-9._:-]{1,128}$' THEN
        RAISE EXCEPTION 'Outbox worker identifier is invalid'
          USING ERRCODE = '22023';
      END IF;
      IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'Outbox claim batch size is outside permitted bounds'
          USING ERRCODE = '22023';
      END IF;
      IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 5 AND 3600 THEN
        RAISE EXCEPTION 'Outbox claim lease duration is outside permitted bounds'
          USING ERRCODE = '22023';
      END IF;

      RETURN QUERY
      WITH candidates AS (
        SELECT o.job_id
          FROM public.rinovyx_commission_suspension_outbox AS o
         WHERE o.tenant_id = p_tenant_id
           AND o.state = 'pending'
           AND o.due_at <= clock_timestamp()
           AND o.next_attempt_at <= clock_timestamp()
           AND o.attempt_count < o.max_attempts
         ORDER BY o.next_attempt_at, o.due_at, o.created_at
         LIMIT p_batch_size
         FOR UPDATE SKIP LOCKED
      ),
      claimed AS (
        UPDATE public.rinovyx_commission_suspension_outbox AS o
           SET state = 'processing',
               attempt_count = o.attempt_count + 1,
               locked_by = p_worker_id,
               locked_until = clock_timestamp() + make_interval(secs => p_lease_seconds::double precision),
               lease_token = pg_catalog.gen_random_uuid()
          FROM candidates AS c
         WHERE o.job_id = c.job_id
           AND o.tenant_id = p_tenant_id
           AND o.state = 'pending'
        RETURNING o.job_id, o.lease_token, o.locked_until, o.attempt_count
      )
      SELECT claimed.job_id, claimed.lease_token, claimed.locked_until, claimed.attempt_count
        FROM claimed;
    END;
    $function$;

    CREATE FUNCTION public.recover_expired_rinovyx_commission_suspension_outbox(
      p_tenant_id text,
      p_batch_size integer
    )
    RETURNS integer
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE recovered_count integer;
    BEGIN
      IF p_tenant_id IS NULL OR current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant_id THEN
        RAISE EXCEPTION 'Outbox recovery tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;
      IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'Outbox recovery batch size is outside permitted bounds'
          USING ERRCODE = '22023';
      END IF;

      WITH expired AS (
        SELECT o.job_id, o.attempt_count, o.max_attempts
          FROM public.rinovyx_commission_suspension_outbox AS o
         WHERE o.tenant_id = p_tenant_id
           AND o.state = 'processing'
           AND o.locked_until <= clock_timestamp()
         ORDER BY o.locked_until, o.created_at
         LIMIT p_batch_size
         FOR UPDATE SKIP LOCKED
      ),
      recovered AS (
        UPDATE public.rinovyx_commission_suspension_outbox AS o
           SET state = CASE
                 WHEN e.attempt_count < e.max_attempts THEN 'pending'
                 ELSE 'dead_letter'
               END,
               locked_by = NULL,
               locked_until = NULL,
               lease_token = NULL,
               next_attempt_at = CASE
                 WHEN e.attempt_count < e.max_attempts THEN
                   GREATEST(
                     o.due_at,
                     clock_timestamp() + make_interval(
                       secs => LEAST(
                         3600.0::double precision,
                         15.0::double precision * power(
                           2.0::double precision,
                           LEAST(GREATEST(e.attempt_count - 1, 0), 8)::double precision
                         )
                       )
                     )
                   )
                 ELSE o.next_attempt_at
               END,
               last_error_code = CASE
                 WHEN e.attempt_count < e.max_attempts THEN 'lease_expired'
                 ELSE 'lease_expired_attempts_exhausted'
               END
          FROM expired AS e
         WHERE o.job_id = e.job_id
           AND o.tenant_id = p_tenant_id
           AND o.state = 'processing'
           AND o.locked_until <= clock_timestamp()
        RETURNING o.job_id
      )
      SELECT count(*)::integer INTO recovered_count FROM recovered;

      RETURN recovered_count;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.claim_rinovyx_commission_suspension_outbox(
      text, text, integer, integer
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.recover_expired_rinovyx_commission_suspension_outbox(
      text, integer
    ) FROM PUBLIC, infinyx_app;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 046 is forward-only: removing atomic claim and expired-lease recovery would weaken durable financial controls.'
  );
};
