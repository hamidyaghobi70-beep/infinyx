exports.shorthands = undefined;

/**
 * Re-check seller consent and selected discovery mode at the durable provider
 * reservation boundary. Historical migration 165 remains immutable.
 */
exports.up = pgm => pgm.sql(`
  CREATE FUNCTION public.lock_rinovyx_rina_prospect_consent_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(
      'rina-consent:' || OLD.tenant_id || ':' || OLD.user_id::text, 0
    ));
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_rina_prospect_consent_update_lock
    BEFORE UPDATE OF enabled, discovery_modes
    ON public.rinovyx_rina_prospect_preferences
    FOR EACH ROW EXECUTE FUNCTION public.lock_rinovyx_rina_prospect_consent_change();

  CREATE TRIGGER rinovyx_rina_prospect_consent_delete_lock
    BEFORE DELETE
    ON public.rinovyx_rina_prospect_preferences
    FOR EACH ROW EXECUTE FUNCTION public.lock_rinovyx_rina_prospect_consent_change();

  CREATE OR REPLACE FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(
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

    -- Serialize this reservation with seller opt-out updates/deletes. The
    -- preference trigger takes the same transaction lock before changing consent.
    PERFORM pg_advisory_xact_lock(hashtextextended(
      'rina-consent:' || p_tenant_id || ':' || p_subject_id::text, 0
    ));

    -- The seller may revoke consent after the worker claims its batch. Re-check
    -- both the opt-in flag and the exact selected mode immediately before quota
    -- reservation/provider dispatch. RLS exposes only enabled seller rows.
    IF NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_rina_prospect_preferences pref
       WHERE pref.tenant_id = p_tenant_id
         AND pref.user_id = p_subject_id
         AND pref.enabled = true
         AND p_discovery_mode = ANY(pref.discovery_modes)
    ) THEN
      RETURN false;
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
`);

exports.down = pgm => pgm.sql(`
  DROP TRIGGER rinovyx_rina_prospect_consent_update_lock
    ON public.rinovyx_rina_prospect_preferences;
  DROP TRIGGER rinovyx_rina_prospect_consent_delete_lock
    ON public.rinovyx_rina_prospect_preferences;
  DROP FUNCTION public.lock_rinovyx_rina_prospect_consent_change();

  -- Restore the migration-165 implementation while preserving its historical
  -- behavior. Migration 164 still blocks ingestion after consent revocation.
  CREATE OR REPLACE FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(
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
`);
