exports.shorthands = undefined;

/**
 * Control-plane registry and durable quota ledger for Rina public-source discovery.
 * Provider secret values are never stored here. No application role is granted
 * access; a separately provisioned worker identity is required before activation.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_rina_prospect_sources (
    source_key varchar(32) PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT false,
    allowed_modes text[] NOT NULL,
    approval_reference varchar(200) NOT NULL,
    approval_expires_at timestamptz,
    secret_reference_name varchar(160),
    max_results_per_request smallint NOT NULL DEFAULT 10,
    global_daily_request_limit integer NOT NULL,
    tenant_daily_request_limit integer NOT NULL,
    health_state varchar(16) NOT NULL DEFAULT 'unconfigured',
    config_revision integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_rina_sources_key CHECK (
      source_key IN ('instagram','facebook','tiktok','telegram','linkedin','web')
    ),
    CONSTRAINT rinovyx_rina_sources_modes CHECK (
      cardinality(allowed_modes) BETWEEN 1 AND 2
      AND allowed_modes <@ ARRAY['related_pages','buyer_intent']::text[]
      AND array_position(allowed_modes,NULL) IS NULL
      AND (cardinality(allowed_modes) = 1 OR allowed_modes[1] <> allowed_modes[2])
    ),
    CONSTRAINT rinovyx_rina_sources_approval CHECK (length(btrim(approval_reference)) BETWEEN 1 AND 200),
    CONSTRAINT rinovyx_rina_sources_secret_ref CHECK (
      secret_reference_name IS NULL OR secret_reference_name ~ '^RINOVYX_RINA_SECRET_[A-Z0-9_]{1,140}
    CONSTRAINT rinovyx_rina_sources_result_cap CHECK (max_results_per_request BETWEEN 1 AND 25),
    CONSTRAINT rinovyx_rina_sources_global_quota CHECK (global_daily_request_limit BETWEEN 1 AND 100000),
    CONSTRAINT rinovyx_rina_sources_tenant_quota CHECK (
      tenant_daily_request_limit BETWEEN 1 AND global_daily_request_limit
    ),
    CONSTRAINT rinovyx_rina_sources_health CHECK (
      health_state IN ('unconfigured','healthy','degraded','disabled')
    ),
    CONSTRAINT rinovyx_rina_sources_revision CHECK (config_revision > 0)
  );

  CREATE TABLE public.rinovyx_rina_prospect_usage_events (
    event_id uuid PRIMARY KEY,
    source_key varchar(32) NOT NULL REFERENCES public.rinovyx_rina_prospect_sources(source_key) ON DELETE RESTRICT,
    tenant_id text NOT NULL,
    request_id uuid NOT NULL,
    discovery_mode varchar(24) NOT NULL,
    event_type varchar(16) NOT NULL,
    result_count smallint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_rina_usage_mode CHECK (discovery_mode IN ('related_pages','buyer_intent')),
    CONSTRAINT rinovyx_rina_usage_type CHECK (event_type IN ('reserved','succeeded','failed')),
    CONSTRAINT rinovyx_rina_usage_result_count CHECK (result_count BETWEEN 0 AND 25),
    CONSTRAINT rinovyx_rina_usage_event_unique UNIQUE (source_key,request_id,event_type)
  );

  CREATE INDEX rinovyx_rina_usage_global_daily_idx
    ON public.rinovyx_rina_prospect_usage_events
      (source_key,created_at)
    WHERE event_type = 'reserved';
  CREATE INDEX rinovyx_rina_usage_tenant_daily_idx
    ON public.rinovyx_rina_prospect_usage_events
      (source_key,tenant_id,created_at)
    WHERE event_type = 'reserved';
  CREATE INDEX rinovyx_rina_usage_request_idx
    ON public.rinovyx_rina_prospect_usage_events (source_key,request_id,event_type);

  CREATE FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX Rina prospect usage events are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_rina_prospect_usage_append_only
    BEFORE UPDATE OR DELETE ON public.rinovyx_rina_prospect_usage_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation();

  CREATE FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(
    p_source_key varchar,
    p_tenant_id text,
    p_discovery_mode varchar,
    p_request_id uuid
  ) RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = on
  AS $function$
  DECLARE
    v_global_limit integer;
    v_tenant_limit integer;
    v_enabled boolean;
    v_health varchar(16);
    v_expiry timestamptz;
    v_modes text[];
    v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
    v_global_count bigint;
    v_tenant_count bigint;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina quota function owner must not be superuser or bypass RLS';
    END IF;
    IF p_tenant_id IS NULL OR length(btrim(p_tenant_id)) = 0 OR length(p_tenant_id) > 256
       OR p_request_id IS NULL
       OR p_discovery_mode NOT IN ('related_pages','buyer_intent') THEN
      RAISE EXCEPTION 'Invalid Rina source usage reservation';
    END IF;

    SELECT enabled, health_state, approval_expires_at, allowed_modes,
           global_daily_request_limit, tenant_daily_request_limit
      INTO v_enabled, v_health, v_expiry, v_modes, v_global_limit, v_tenant_limit
      FROM public.rinovyx_rina_prospect_sources
     WHERE source_key = p_source_key
     FOR SHARE;

    IF NOT FOUND OR NOT v_enabled OR v_health <> 'healthy'
       OR (v_expiry IS NOT NULL AND v_expiry <= clock_timestamp())
       OR NOT (p_discovery_mode = ANY(v_modes)) THEN
      RETURN false;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_source_key || ':' || v_today::text || ':global', 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(
      p_source_key || ':' || v_today::text || ':tenant:' || p_tenant_id, 0
    ));

    SELECT count(*) INTO v_global_count
      FROM public.rinovyx_rina_prospect_usage_events
     WHERE source_key = p_source_key AND event_type = 'reserved'
       AND (created_at AT TIME ZONE 'UTC')::date = v_today;
    IF v_global_count >= v_global_limit THEN RETURN false; END IF;

    SELECT count(*) INTO v_tenant_count
      FROM public.rinovyx_rina_prospect_usage_events
     WHERE source_key = p_source_key AND tenant_id = p_tenant_id
       AND event_type = 'reserved'
       AND (created_at AT TIME ZONE 'UTC')::date = v_today;
    IF v_tenant_count >= v_tenant_limit THEN RETURN false; END IF;

    INSERT INTO public.rinovyx_rina_prospect_usage_events
      (event_id,source_key,tenant_id,request_id,discovery_mode,event_type,result_count)
    VALUES (gen_random_uuid(),p_source_key,p_tenant_id,p_request_id,p_discovery_mode,'reserved',0)
    ON CONFLICT (source_key,request_id,event_type) DO NOTHING;

    RETURN FOUND;
  END;
  $function$;

  CREATE FUNCTION public.record_rinovyx_rina_prospect_source_result(
    p_source_key varchar,
    p_tenant_id text,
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
    v_max_results smallint;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina quota function owner must not be superuser or bypass RLS';
    END IF;
    IF p_outcome NOT IN ('succeeded','failed')
       OR p_result_count NOT BETWEEN 0 AND 25
       OR (p_outcome = 'failed' AND p_result_count <> 0) THEN
      RAISE EXCEPTION 'Invalid Rina source usage result';
    END IF;

    SELECT max_results_per_request INTO v_max_results
      FROM public.rinovyx_rina_prospect_sources
     WHERE source_key = p_source_key;
    IF NOT FOUND OR p_result_count > v_max_results THEN
      RAISE EXCEPTION 'Rina source result exceeds the registered cap';
    END IF;

    INSERT INTO public.rinovyx_rina_prospect_usage_events
      (event_id,source_key,tenant_id,request_id,discovery_mode,event_type,result_count)
    SELECT gen_random_uuid(),p_source_key,p_tenant_id,p_request_id,p_discovery_mode,p_outcome,p_result_count
     WHERE EXISTS (
       SELECT 1 FROM public.rinovyx_rina_prospect_usage_events
        WHERE source_key = p_source_key AND tenant_id = p_tenant_id
          AND request_id = p_request_id AND discovery_mode = p_discovery_mode
          AND event_type = 'reserved'
     )
    ON CONFLICT (source_key,request_id,event_type) DO NOTHING;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Rina source usage reservation was not found';
    END IF;
  END;
  $function$;

  REVOKE ALL ON public.rinovyx_rina_prospect_sources FROM PUBLIC,infinyx_app;
  REVOKE ALL ON public.rinovyx_rina_prospect_usage_events FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation() FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid) FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint) FROM PUBLIC,infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  DROP FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint);
  DROP FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid);
  DROP TABLE public.rinovyx_rina_prospect_usage_events;
  DROP FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation();
  DROP TABLE public.rinovyx_rina_prospect_sources;
`);

    ),
    CONSTRAINT rinovyx_rina_sources_result_cap CHECK (max_results_per_request BETWEEN 1 AND 25),
    CONSTRAINT rinovyx_rina_sources_global_quota CHECK (global_daily_request_limit BETWEEN 1 AND 100000),
    CONSTRAINT rinovyx_rina_sources_tenant_quota CHECK (
      tenant_daily_request_limit BETWEEN 1 AND global_daily_request_limit
    ),
    CONSTRAINT rinovyx_rina_sources_health CHECK (
      health_state IN ('unconfigured','healthy','degraded','disabled')
    ),
    CONSTRAINT rinovyx_rina_sources_revision CHECK (config_revision > 0)
  );

  CREATE TABLE public.rinovyx_rina_prospect_usage_events (
    event_id uuid PRIMARY KEY,
    source_key varchar(32) NOT NULL REFERENCES public.rinovyx_rina_prospect_sources(source_key) ON DELETE RESTRICT,
    tenant_id text NOT NULL,
    request_id uuid NOT NULL,
    discovery_mode varchar(24) NOT NULL,
    event_type varchar(16) NOT NULL,
    result_count smallint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_rina_usage_mode CHECK (discovery_mode IN ('related_pages','buyer_intent')),
    CONSTRAINT rinovyx_rina_usage_type CHECK (event_type IN ('reserved','succeeded','failed')),
    CONSTRAINT rinovyx_rina_usage_result_count CHECK (result_count BETWEEN 0 AND 25),
    CONSTRAINT rinovyx_rina_usage_event_unique UNIQUE (source_key,request_id,event_type)
  );

  CREATE INDEX rinovyx_rina_usage_global_daily_idx
    ON public.rinovyx_rina_prospect_usage_events
      (source_key,created_at)
    WHERE event_type = 'reserved';
  CREATE INDEX rinovyx_rina_usage_tenant_daily_idx
    ON public.rinovyx_rina_prospect_usage_events
      (source_key,tenant_id,created_at)
    WHERE event_type = 'reserved';
  CREATE INDEX rinovyx_rina_usage_request_idx
    ON public.rinovyx_rina_prospect_usage_events (source_key,request_id,event_type);

  CREATE FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX Rina prospect usage events are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_rina_prospect_usage_append_only
    BEFORE UPDATE OR DELETE ON public.rinovyx_rina_prospect_usage_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation();

  CREATE FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(
    p_source_key varchar,
    p_tenant_id text,
    p_discovery_mode varchar,
    p_request_id uuid
  ) RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = on
  AS $function$
  DECLARE
    v_global_limit integer;
    v_tenant_limit integer;
    v_enabled boolean;
    v_health varchar(16);
    v_expiry timestamptz;
    v_modes text[];
    v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
    v_global_count bigint;
    v_tenant_count bigint;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina quota function owner must not be superuser or bypass RLS';
    END IF;
    IF p_tenant_id IS NULL OR length(btrim(p_tenant_id)) = 0 OR length(p_tenant_id) > 256
       OR p_request_id IS NULL
       OR p_discovery_mode NOT IN ('related_pages','buyer_intent') THEN
      RAISE EXCEPTION 'Invalid Rina source usage reservation';
    END IF;

    SELECT enabled, health_state, approval_expires_at, allowed_modes,
           global_daily_request_limit, tenant_daily_request_limit
      INTO v_enabled, v_health, v_expiry, v_modes, v_global_limit, v_tenant_limit
      FROM public.rinovyx_rina_prospect_sources
     WHERE source_key = p_source_key
     FOR SHARE;

    IF NOT FOUND OR NOT v_enabled OR v_health <> 'healthy'
       OR (v_expiry IS NOT NULL AND v_expiry <= clock_timestamp())
       OR NOT (p_discovery_mode = ANY(v_modes)) THEN
      RETURN false;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_source_key || ':' || v_today::text || ':global', 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(
      p_source_key || ':' || v_today::text || ':tenant:' || p_tenant_id, 0
    ));

    SELECT count(*) INTO v_global_count
      FROM public.rinovyx_rina_prospect_usage_events
     WHERE source_key = p_source_key AND event_type = 'reserved'
       AND (created_at AT TIME ZONE 'UTC')::date = v_today;
    IF v_global_count >= v_global_limit THEN RETURN false; END IF;

    SELECT count(*) INTO v_tenant_count
      FROM public.rinovyx_rina_prospect_usage_events
     WHERE source_key = p_source_key AND tenant_id = p_tenant_id
       AND event_type = 'reserved'
       AND (created_at AT TIME ZONE 'UTC')::date = v_today;
    IF v_tenant_count >= v_tenant_limit THEN RETURN false; END IF;

    INSERT INTO public.rinovyx_rina_prospect_usage_events
      (event_id,source_key,tenant_id,request_id,discovery_mode,event_type,result_count)
    VALUES (gen_random_uuid(),p_source_key,p_tenant_id,p_request_id,p_discovery_mode,'reserved',0)
    ON CONFLICT (source_key,request_id,event_type) DO NOTHING;

    RETURN FOUND;
  END;
  $function$;

  CREATE FUNCTION public.record_rinovyx_rina_prospect_source_result(
    p_source_key varchar,
    p_tenant_id text,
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
    v_max_results smallint;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina quota function owner must not be superuser or bypass RLS';
    END IF;
    IF p_outcome NOT IN ('succeeded','failed')
       OR p_result_count NOT BETWEEN 0 AND 25
       OR (p_outcome = 'failed' AND p_result_count <> 0) THEN
      RAISE EXCEPTION 'Invalid Rina source usage result';
    END IF;

    SELECT max_results_per_request INTO v_max_results
      FROM public.rinovyx_rina_prospect_sources
     WHERE source_key = p_source_key;
    IF NOT FOUND OR p_result_count > v_max_results THEN
      RAISE EXCEPTION 'Rina source result exceeds the registered cap';
    END IF;

    INSERT INTO public.rinovyx_rina_prospect_usage_events
      (event_id,source_key,tenant_id,request_id,discovery_mode,event_type,result_count)
    SELECT gen_random_uuid(),p_source_key,p_tenant_id,p_request_id,p_discovery_mode,p_outcome,p_result_count
     WHERE EXISTS (
       SELECT 1 FROM public.rinovyx_rina_prospect_usage_events
        WHERE source_key = p_source_key AND tenant_id = p_tenant_id
          AND request_id = p_request_id AND discovery_mode = p_discovery_mode
          AND event_type = 'reserved'
     )
    ON CONFLICT (source_key,request_id,event_type) DO NOTHING;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Rina source usage reservation was not found';
    END IF;
  END;
  $function$;

  REVOKE ALL ON public.rinovyx_rina_prospect_sources FROM PUBLIC,infinyx_app;
  REVOKE ALL ON public.rinovyx_rina_prospect_usage_events FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation() FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid) FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint) FROM PUBLIC,infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  DROP FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint);
  DROP FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid);
  DROP TABLE public.rinovyx_rina_prospect_usage_events;
  DROP FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation();
  DROP TABLE public.rinovyx_rina_prospect_sources;
`);

    ),
    CONSTRAINT rinovyx_rina_sources_result_cap CHECK (max_results_per_request BETWEEN 1 AND 25),
    CONSTRAINT rinovyx_rina_sources_global_quota CHECK (global_daily_request_limit BETWEEN 1 AND 100000),
    CONSTRAINT rinovyx_rina_sources_tenant_quota CHECK (
      tenant_daily_request_limit BETWEEN 1 AND global_daily_request_limit
    ),
    CONSTRAINT rinovyx_rina_sources_health CHECK (
      health_state IN ('unconfigured','healthy','degraded','disabled')
    ),
    CONSTRAINT rinovyx_rina_sources_revision CHECK (config_revision > 0)
  );

  CREATE TABLE public.rinovyx_rina_prospect_usage_events (
    event_id uuid PRIMARY KEY,
    source_key varchar(32) NOT NULL REFERENCES public.rinovyx_rina_prospect_sources(source_key) ON DELETE RESTRICT,
    tenant_id text NOT NULL,
    request_id uuid NOT NULL,
    discovery_mode varchar(24) NOT NULL,
    event_type varchar(16) NOT NULL,
    result_count smallint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_rina_usage_mode CHECK (discovery_mode IN ('related_pages','buyer_intent')),
    CONSTRAINT rinovyx_rina_usage_type CHECK (event_type IN ('reserved','succeeded','failed')),
    CONSTRAINT rinovyx_rina_usage_result_count CHECK (result_count BETWEEN 0 AND 25),
    CONSTRAINT rinovyx_rina_usage_event_unique UNIQUE (source_key,request_id,event_type)
  );

  CREATE INDEX rinovyx_rina_usage_global_daily_idx
    ON public.rinovyx_rina_prospect_usage_events
      (source_key,created_at)
    WHERE event_type = 'reserved';
  CREATE INDEX rinovyx_rina_usage_tenant_daily_idx
    ON public.rinovyx_rina_prospect_usage_events
      (source_key,tenant_id,created_at)
    WHERE event_type = 'reserved';
  CREATE INDEX rinovyx_rina_usage_request_idx
    ON public.rinovyx_rina_prospect_usage_events (source_key,request_id,event_type);

  CREATE FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX Rina prospect usage events are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_rina_prospect_usage_append_only
    BEFORE UPDATE OR DELETE ON public.rinovyx_rina_prospect_usage_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation();

  CREATE FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(
    p_source_key varchar,
    p_tenant_id text,
    p_discovery_mode varchar,
    p_request_id uuid
  ) RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = on
  AS $function$
  DECLARE
    v_global_limit integer;
    v_tenant_limit integer;
    v_enabled boolean;
    v_health varchar(16);
    v_expiry timestamptz;
    v_modes text[];
    v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
    v_global_count bigint;
    v_tenant_count bigint;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina quota function owner must not be superuser or bypass RLS';
    END IF;
    IF p_tenant_id IS NULL OR length(btrim(p_tenant_id)) = 0 OR length(p_tenant_id) > 256
       OR p_request_id IS NULL
       OR p_discovery_mode NOT IN ('related_pages','buyer_intent') THEN
      RAISE EXCEPTION 'Invalid Rina source usage reservation';
    END IF;

    SELECT enabled, health_state, approval_expires_at, allowed_modes,
           global_daily_request_limit, tenant_daily_request_limit
      INTO v_enabled, v_health, v_expiry, v_modes, v_global_limit, v_tenant_limit
      FROM public.rinovyx_rina_prospect_sources
     WHERE source_key = p_source_key
     FOR SHARE;

    IF NOT FOUND OR NOT v_enabled OR v_health <> 'healthy'
       OR (v_expiry IS NOT NULL AND v_expiry <= clock_timestamp())
       OR NOT (p_discovery_mode = ANY(v_modes)) THEN
      RETURN false;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_source_key || ':' || v_today::text || ':global', 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(
      p_source_key || ':' || v_today::text || ':tenant:' || p_tenant_id, 0
    ));

    SELECT count(*) INTO v_global_count
      FROM public.rinovyx_rina_prospect_usage_events
     WHERE source_key = p_source_key AND event_type = 'reserved'
       AND (created_at AT TIME ZONE 'UTC')::date = v_today;
    IF v_global_count >= v_global_limit THEN RETURN false; END IF;

    SELECT count(*) INTO v_tenant_count
      FROM public.rinovyx_rina_prospect_usage_events
     WHERE source_key = p_source_key AND tenant_id = p_tenant_id
       AND event_type = 'reserved'
       AND (created_at AT TIME ZONE 'UTC')::date = v_today;
    IF v_tenant_count >= v_tenant_limit THEN RETURN false; END IF;

    INSERT INTO public.rinovyx_rina_prospect_usage_events
      (event_id,source_key,tenant_id,request_id,discovery_mode,event_type,result_count)
    VALUES (gen_random_uuid(),p_source_key,p_tenant_id,p_request_id,p_discovery_mode,'reserved',0)
    ON CONFLICT (source_key,request_id,event_type) DO NOTHING;

    RETURN FOUND;
  END;
  $function$;

  CREATE FUNCTION public.record_rinovyx_rina_prospect_source_result(
    p_source_key varchar,
    p_tenant_id text,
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
    v_max_results smallint;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina quota function owner must not be superuser or bypass RLS';
    END IF;
    IF p_outcome NOT IN ('succeeded','failed')
       OR p_result_count NOT BETWEEN 0 AND 25
       OR (p_outcome = 'failed' AND p_result_count <> 0) THEN
      RAISE EXCEPTION 'Invalid Rina source usage result';
    END IF;

    SELECT max_results_per_request INTO v_max_results
      FROM public.rinovyx_rina_prospect_sources
     WHERE source_key = p_source_key;
    IF NOT FOUND OR p_result_count > v_max_results THEN
      RAISE EXCEPTION 'Rina source result exceeds the registered cap';
    END IF;

    INSERT INTO public.rinovyx_rina_prospect_usage_events
      (event_id,source_key,tenant_id,request_id,discovery_mode,event_type,result_count)
    SELECT gen_random_uuid(),p_source_key,p_tenant_id,p_request_id,p_discovery_mode,p_outcome,p_result_count
     WHERE EXISTS (
       SELECT 1 FROM public.rinovyx_rina_prospect_usage_events
        WHERE source_key = p_source_key AND tenant_id = p_tenant_id
          AND request_id = p_request_id AND discovery_mode = p_discovery_mode
          AND event_type = 'reserved'
     )
    ON CONFLICT (source_key,request_id,event_type) DO NOTHING;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Rina source usage reservation was not found';
    END IF;
  END;
  $function$;

  REVOKE ALL ON public.rinovyx_rina_prospect_sources FROM PUBLIC,infinyx_app;
  REVOKE ALL ON public.rinovyx_rina_prospect_usage_events FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation() FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid) FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint) FROM PUBLIC,infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  DROP FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint);
  DROP FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid);
  DROP TABLE public.rinovyx_rina_prospect_usage_events;
  DROP FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation();
  DROP TABLE public.rinovyx_rina_prospect_sources;
`);

    ),
    CONSTRAINT rinovyx_rina_sources_result_cap CHECK (max_results_per_request BETWEEN 1 AND 25),
    CONSTRAINT rinovyx_rina_sources_global_quota CHECK (global_daily_request_limit BETWEEN 1 AND 100000),
    CONSTRAINT rinovyx_rina_sources_tenant_quota CHECK (
      tenant_daily_request_limit BETWEEN 1 AND global_daily_request_limit
    ),
    CONSTRAINT rinovyx_rina_sources_health CHECK (
      health_state IN ('unconfigured','healthy','degraded','disabled')
    ),
    CONSTRAINT rinovyx_rina_sources_revision CHECK (config_revision > 0)
  );

  CREATE TABLE public.rinovyx_rina_prospect_usage_events (
    event_id uuid PRIMARY KEY,
    source_key varchar(32) NOT NULL REFERENCES public.rinovyx_rina_prospect_sources(source_key) ON DELETE RESTRICT,
    tenant_id text NOT NULL,
    request_id uuid NOT NULL,
    discovery_mode varchar(24) NOT NULL,
    event_type varchar(16) NOT NULL,
    result_count smallint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_rina_usage_mode CHECK (discovery_mode IN ('related_pages','buyer_intent')),
    CONSTRAINT rinovyx_rina_usage_type CHECK (event_type IN ('reserved','succeeded','failed')),
    CONSTRAINT rinovyx_rina_usage_result_count CHECK (result_count BETWEEN 0 AND 25),
    CONSTRAINT rinovyx_rina_usage_event_unique UNIQUE (source_key,request_id,event_type)
  );

  CREATE INDEX rinovyx_rina_usage_global_daily_idx
    ON public.rinovyx_rina_prospect_usage_events
      (source_key,created_at)
    WHERE event_type = 'reserved';
  CREATE INDEX rinovyx_rina_usage_tenant_daily_idx
    ON public.rinovyx_rina_prospect_usage_events
      (source_key,tenant_id,created_at)
    WHERE event_type = 'reserved';
  CREATE INDEX rinovyx_rina_usage_request_idx
    ON public.rinovyx_rina_prospect_usage_events (source_key,request_id,event_type);

  CREATE FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX Rina prospect usage events are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_rina_prospect_usage_append_only
    BEFORE UPDATE OR DELETE ON public.rinovyx_rina_prospect_usage_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation();

  CREATE FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(
    p_source_key varchar,
    p_tenant_id text,
    p_discovery_mode varchar,
    p_request_id uuid
  ) RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = on
  AS $function$
  DECLARE
    v_global_limit integer;
    v_tenant_limit integer;
    v_enabled boolean;
    v_health varchar(16);
    v_expiry timestamptz;
    v_modes text[];
    v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
    v_global_count bigint;
    v_tenant_count bigint;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina quota function owner must not be superuser or bypass RLS';
    END IF;
    IF p_tenant_id IS NULL OR length(btrim(p_tenant_id)) = 0 OR length(p_tenant_id) > 256
       OR p_request_id IS NULL
       OR p_discovery_mode NOT IN ('related_pages','buyer_intent') THEN
      RAISE EXCEPTION 'Invalid Rina source usage reservation';
    END IF;

    SELECT enabled, health_state, approval_expires_at, allowed_modes,
           global_daily_request_limit, tenant_daily_request_limit
      INTO v_enabled, v_health, v_expiry, v_modes, v_global_limit, v_tenant_limit
      FROM public.rinovyx_rina_prospect_sources
     WHERE source_key = p_source_key
     FOR SHARE;

    IF NOT FOUND OR NOT v_enabled OR v_health <> 'healthy'
       OR (v_expiry IS NOT NULL AND v_expiry <= clock_timestamp())
       OR NOT (p_discovery_mode = ANY(v_modes)) THEN
      RETURN false;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_source_key || ':' || v_today::text || ':global', 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(
      p_source_key || ':' || v_today::text || ':tenant:' || p_tenant_id, 0
    ));

    SELECT count(*) INTO v_global_count
      FROM public.rinovyx_rina_prospect_usage_events
     WHERE source_key = p_source_key AND event_type = 'reserved'
       AND (created_at AT TIME ZONE 'UTC')::date = v_today;
    IF v_global_count >= v_global_limit THEN RETURN false; END IF;

    SELECT count(*) INTO v_tenant_count
      FROM public.rinovyx_rina_prospect_usage_events
     WHERE source_key = p_source_key AND tenant_id = p_tenant_id
       AND event_type = 'reserved'
       AND (created_at AT TIME ZONE 'UTC')::date = v_today;
    IF v_tenant_count >= v_tenant_limit THEN RETURN false; END IF;

    INSERT INTO public.rinovyx_rina_prospect_usage_events
      (event_id,source_key,tenant_id,request_id,discovery_mode,event_type,result_count)
    VALUES (gen_random_uuid(),p_source_key,p_tenant_id,p_request_id,p_discovery_mode,'reserved',0)
    ON CONFLICT (source_key,request_id,event_type) DO NOTHING;

    RETURN FOUND;
  END;
  $function$;

  CREATE FUNCTION public.record_rinovyx_rina_prospect_source_result(
    p_source_key varchar,
    p_tenant_id text,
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
    v_max_results smallint;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina quota function owner must not be superuser or bypass RLS';
    END IF;
    IF p_outcome NOT IN ('succeeded','failed')
       OR p_result_count NOT BETWEEN 0 AND 25
       OR (p_outcome = 'failed' AND p_result_count <> 0) THEN
      RAISE EXCEPTION 'Invalid Rina source usage result';
    END IF;

    SELECT max_results_per_request INTO v_max_results
      FROM public.rinovyx_rina_prospect_sources
     WHERE source_key = p_source_key;
    IF NOT FOUND OR p_result_count > v_max_results THEN
      RAISE EXCEPTION 'Rina source result exceeds the registered cap';
    END IF;

    INSERT INTO public.rinovyx_rina_prospect_usage_events
      (event_id,source_key,tenant_id,request_id,discovery_mode,event_type,result_count)
    SELECT gen_random_uuid(),p_source_key,p_tenant_id,p_request_id,p_discovery_mode,p_outcome,p_result_count
     WHERE EXISTS (
       SELECT 1 FROM public.rinovyx_rina_prospect_usage_events
        WHERE source_key = p_source_key AND tenant_id = p_tenant_id
          AND request_id = p_request_id AND discovery_mode = p_discovery_mode
          AND event_type = 'reserved'
     )
    ON CONFLICT (source_key,request_id,event_type) DO NOTHING;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Rina source usage reservation was not found';
    END IF;
  END;
  $function$;

  REVOKE ALL ON public.rinovyx_rina_prospect_sources FROM PUBLIC,infinyx_app;
  REVOKE ALL ON public.rinovyx_rina_prospect_usage_events FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation() FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid) FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint) FROM PUBLIC,infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  DROP FUNCTION public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint);
  DROP FUNCTION public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid);
  DROP TABLE public.rinovyx_rina_prospect_usage_events;
  DROP FUNCTION public.reject_rinovyx_rina_prospect_usage_mutation();
  DROP TABLE public.rinovyx_rina_prospect_sources;
`);
