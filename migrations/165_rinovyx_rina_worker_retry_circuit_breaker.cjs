exports.shorthands = undefined;

/**
 * Durable per-source/per-seller retry state and a bounded half-open circuit.
 * Error text, credentials and provider payloads are deliberately not persisted.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_rina_prospect_source_retry_state (
    source_key varchar(32) NOT NULL
      REFERENCES public.rinovyx_rina_prospect_sources(source_key) ON DELETE RESTRICT,
    tenant_id text NOT NULL,
    subject_id uuid NOT NULL,
    consecutive_failures smallint NOT NULL DEFAULT 0,
    next_attempt_at timestamptz,
    circuit_open_until timestamptz,
    probe_lease_until timestamptz,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (source_key, tenant_id, subject_id),
    CONSTRAINT rinovyx_rina_retry_tenant CHECK (length(btrim(tenant_id)) BETWEEN 1 AND 256),
    CONSTRAINT rinovyx_rina_retry_failures CHECK (consecutive_failures BETWEEN 0 AND 100),
    CONSTRAINT rinovyx_rina_retry_probe CHECK (
      probe_lease_until IS NULL OR consecutive_failures >= 5
    )
  );

  ALTER TABLE public.rinovyx_rina_prospect_source_retry_state ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_rina_prospect_source_retry_state FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_rina_retry_worker_policy
    ON public.rinovyx_rina_prospect_source_retry_state
    FOR ALL TO PUBLIC
    USING (session_user = 'rinovyx_rina_worker')
    WITH CHECK (session_user = 'rinovyx_rina_worker');

  CREATE FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(
    p_source_key varchar,
    p_tenant_id text,
    p_subject_id uuid,
    p_discovery_mode varchar,
    p_request_id uuid
  ) RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = on
  AS $function$
  DECLARE
    v_state public.rinovyx_rina_prospect_source_retry_state%ROWTYPE;
    v_now timestamptz := clock_timestamp();
    v_reserved boolean;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina retry function owner must not be superuser or bypass RLS';
    END IF;
    IF p_tenant_id IS NULL OR length(btrim(p_tenant_id)) = 0 OR length(p_tenant_id) > 256
       OR p_subject_id IS NULL OR p_source_key IS NULL OR p_request_id IS NULL
       OR p_discovery_mode NOT IN ('related_pages','buyer_intent') THEN
      RAISE EXCEPTION 'Invalid Rina retry reservation';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_source_key || ':' || p_tenant_id || ':' || p_subject_id::text, 0));
    INSERT INTO public.rinovyx_rina_prospect_source_retry_state(source_key,tenant_id,subject_id)
    VALUES (p_source_key,p_tenant_id,p_subject_id)
    ON CONFLICT (source_key,tenant_id,subject_id) DO NOTHING;

    SELECT * INTO v_state
      FROM public.rinovyx_rina_prospect_source_retry_state
     WHERE source_key = p_source_key AND tenant_id = p_tenant_id AND subject_id = p_subject_id
     FOR UPDATE;

    IF v_state.next_attempt_at IS NOT NULL AND v_state.next_attempt_at > v_now THEN
      RETURN false;
    END IF;
    IF v_state.circuit_open_until IS NOT NULL AND v_state.circuit_open_until > v_now THEN
      RETURN false;
    END IF;
    IF v_state.consecutive_failures >= 5 THEN
      IF v_state.probe_lease_until IS NOT NULL AND v_state.probe_lease_until > v_now THEN
        RETURN false;
      END IF;
    END IF;

    v_reserved := public.reserve_rinovyx_rina_prospect_source_usage(
      p_source_key,p_tenant_id,p_discovery_mode,p_request_id
    );
    IF v_reserved AND v_state.consecutive_failures >= 5 THEN
      UPDATE public.rinovyx_rina_prospect_source_retry_state
         SET probe_lease_until = v_now + interval '2 minutes',
             updated_at = v_now
       WHERE source_key = p_source_key AND tenant_id = p_tenant_id AND subject_id = p_subject_id;
    END IF;
    RETURN v_reserved;
  END;
  $function$;

  CREATE FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(
    p_source_key varchar,
    p_tenant_id text,
    p_subject_id uuid,
    p_discovery_mode varchar,
    p_request_id uuid,
    p_outcome varchar,
    p_result_count smallint
  ) RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = on
  AS $function$
  DECLARE
    v_failures integer;
    v_now timestamptz := clock_timestamp();
    v_backoff_seconds integer;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina retry function owner must not be superuser or bypass RLS';
    END IF;
    IF p_tenant_id IS NULL OR length(btrim(p_tenant_id)) = 0 OR length(p_tenant_id) > 256
       OR p_subject_id IS NULL OR p_source_key IS NULL OR p_request_id IS NULL
       OR p_discovery_mode NOT IN ('related_pages','buyer_intent')
       OR p_outcome NOT IN ('succeeded','failed')
       OR p_result_count NOT BETWEEN 0 AND 25
       OR (p_outcome = 'failed' AND p_result_count <> 0) THEN
      RAISE EXCEPTION 'Invalid Rina retry outcome';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_source_key || ':' || p_tenant_id || ':' || p_subject_id::text, 0));
    PERFORM public.record_rinovyx_rina_prospect_source_result(
      p_source_key,p_tenant_id,p_discovery_mode,p_request_id,p_outcome,p_result_count
    );

    IF p_outcome = 'succeeded' THEN
      UPDATE public.rinovyx_rina_prospect_source_retry_state
         SET consecutive_failures = 0,
             next_attempt_at = NULL,
             circuit_open_until = NULL,
             probe_lease_until = NULL,
             updated_at = v_now
       WHERE source_key = p_source_key AND tenant_id = p_tenant_id AND subject_id = p_subject_id;
      RETURN;
    END IF;

    INSERT INTO public.rinovyx_rina_prospect_source_retry_state(source_key,tenant_id,subject_id)
    VALUES (p_source_key,p_tenant_id,p_subject_id)
    ON CONFLICT (source_key,tenant_id,subject_id) DO NOTHING;

    SELECT consecutive_failures + 1 INTO v_failures
      FROM public.rinovyx_rina_prospect_source_retry_state
     WHERE source_key = p_source_key AND tenant_id = p_tenant_id AND subject_id = p_subject_id
     FOR UPDATE;
    v_failures := LEAST(COALESCE(v_failures,1),100);
    v_backoff_seconds := LEAST(3600, 30 * (1 << LEAST(v_failures - 1, 7)));

    UPDATE public.rinovyx_rina_prospect_source_retry_state
       SET consecutive_failures = v_failures,
           next_attempt_at = v_now + make_interval(secs => v_backoff_seconds),
           circuit_open_until = CASE
             WHEN v_failures >= 5 THEN v_now + interval '15 minutes'
             ELSE NULL
           END,
           probe_lease_until = NULL,
           updated_at = v_now
     WHERE source_key = p_source_key AND tenant_id = p_tenant_id AND subject_id = p_subject_id;
  END;
  $function$;

  REVOKE ALL ON public.rinovyx_rina_prospect_source_retry_state FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid) FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint) FROM PUBLIC,infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  DROP FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint);
  DROP FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid);
  DROP TABLE public.rinovyx_rina_prospect_source_retry_state;
`);
