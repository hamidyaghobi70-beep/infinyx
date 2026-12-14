exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rac_tasks (
      task_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
      task_type text NOT NULL CHECK (task_type ~ '^[a-z][a-z0-9._-]{0,95}$'),
      input_ref text NOT NULL CHECK (input_ref ~ '^[A-Za-z0-9._:-]{1,256}$'),
      idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
      payload_version integer NOT NULL DEFAULT 1 CHECK (payload_version BETWEEN 1 AND 16),
      status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued','leased','running','retry_wait','cancel_requested',
                          'succeeded','failed','cancelled','dead_letter','reconciliation_required')),
      version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
      attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 20),
      max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 20),
      available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      worker_id text,
      lease_token uuid,
      lease_expires_at timestamptz,
      last_error_code text CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rac_tasks_idempotency_unique UNIQUE (tenant_id, idempotency_key),
      CONSTRAINT rac_tasks_lease_shape CHECK (
        (status IN ('leased','running','cancel_requested')
          AND worker_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
        OR
        (status NOT IN ('leased','running','cancel_requested')
          AND worker_id IS NULL AND lease_token IS NULL AND lease_expires_at IS NULL)
      ),
      CONSTRAINT rac_tasks_attempt_budget CHECK (attempt_count <= max_attempts)
    );

    CREATE INDEX rac_tasks_ready_idx
      ON public.rac_tasks (tenant_id, available_at, created_at)
      WHERE status IN ('queued','retry_wait');

    CREATE INDEX rac_tasks_expired_lease_idx
      ON public.rac_tasks (tenant_id, lease_expires_at)
      WHERE status IN ('leased','running','cancel_requested');

    ALTER TABLE public.rac_tasks ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rac_tasks FORCE ROW LEVEL SECURITY;
    CREATE POLICY rac_tasks_tenant_isolation ON public.rac_tasks
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON TABLE public.rac_tasks FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE ON TABLE public.rac_tasks TO infinyx_app;

    CREATE FUNCTION public.guard_rac_task_update()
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
              OR NEW.lease_token IS DISTINCT FROM OLD.lease_token
              OR NEW.lease_expires_at IS DISTINCT FROM OLD.lease_expires_at) THEN
        RAISE EXCEPTION 'RAC task lease identity is immutable while a lease is active' USING ERRCODE = '23514';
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

    CREATE TRIGGER rac_tasks_guard_update
      BEFORE UPDATE ON public.rac_tasks
      FOR EACH ROW EXECUTE FUNCTION public.guard_rac_task_update();

    CREATE FUNCTION public.claim_rac_tasks_for_current_tenant(
      p_worker_id text,
      p_batch_size integer,
      p_lease_seconds integer
    )
    RETURNS TABLE (
      task_id uuid,
      task_type text,
      input_ref text,
      payload_version integer,
      idempotency_key text,
      version bigint,
      attempt_count integer,
      max_attempts integer,
      available_at timestamptz,
      worker_id text,
      lease_token uuid,
      lease_expires_at timestamptz,
      created_at timestamptz,
      updated_at timestamptz
    )
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF current_setting('app.tenant_id', true) IS NULL
         OR current_setting('app.tenant_id', true) = '' THEN
        RAISE EXCEPTION 'RAC task tenant context is required' USING ERRCODE = '42501';
      END IF;
      IF p_worker_id IS NULL OR p_worker_id !~ '^[A-Za-z0-9._:-]{1,128}$'
         OR p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 25
         OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900 THEN
        RAISE EXCEPTION 'RAC task claim parameters are invalid' USING ERRCODE = '22023';
      END IF;

      RETURN QUERY
      WITH candidates AS (
        SELECT t.task_id
          FROM public.rac_tasks AS t
         WHERE t.tenant_id = current_setting('app.tenant_id', true)
           AND t.status IN ('queued','retry_wait')
           AND t.available_at <= clock_timestamp()
           AND t.attempt_count < t.max_attempts
         ORDER BY t.available_at, t.created_at
         LIMIT p_batch_size
         FOR UPDATE SKIP LOCKED
      ),
      claimed AS (
        UPDATE public.rac_tasks AS t
           SET status = 'leased',
               version = t.version + 1,
               worker_id = p_worker_id,
               lease_token = gen_random_uuid(),
               lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds::double precision)
          FROM candidates AS c
         WHERE t.task_id = c.task_id
           AND t.status IN ('queued','retry_wait')
        RETURNING t.*
      )
      SELECT c.task_id, c.task_type, c.input_ref, c.payload_version, c.idempotency_key,
             c.version, c.attempt_count, c.max_attempts, c.available_at,
             c.worker_id, c.lease_token, c.lease_expires_at, c.created_at, c.updated_at
        FROM claimed c;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.claim_rac_tasks_for_current_tenant(text, integer, integer) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.claim_rac_tasks_for_current_tenant(text, integer, integer) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 095 is forward-only: removing the RAC task ledger would invalidate task history and recovery guarantees.');
};
