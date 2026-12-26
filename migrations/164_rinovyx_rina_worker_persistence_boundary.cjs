exports.shorthands = undefined;

/**
 * Rina worker persistence boundary.
 * RLS-checked SECURITY DEFINER routines expose only narrow function grants.
 * No database role is created and no BYPASSRLS privilege is required.
 */
exports.up = pgm => pgm.sql(`
  ALTER TABLE public.rinovyx_rina_prospect_preferences
    ADD COLUMN last_discovery_at timestamptz;

  CREATE INDEX rinovyx_rina_prospect_worker_rotation_idx
    ON public.rinovyx_rina_prospect_preferences
      (last_discovery_at ASC NULLS FIRST, updated_at ASC, tenant_id, user_id)
    WHERE enabled = true;

  CREATE FUNCTION public.rinovyx_rina_worker_list_targets(p_limit integer)
  RETURNS TABLE (
    tenant_id text,
    user_id uuid,
    discovery_query text,
    category_code text,
    discovery_modes text[]
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = on
  AS $function$
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina worker function owner must not bypass RLS' USING ERRCODE = '42501';
    END IF;
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
      RAISE EXCEPTION 'Invalid Rina worker target limit' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    WITH selected AS (
      SELECT pref.tenant_id, pref.user_id
        FROM public.rinovyx_rina_prospect_preferences pref
       WHERE pref.enabled = true
         AND EXISTS (
           SELECT 1 FROM public.products p
            WHERE p.tenant_id = pref.tenant_id
              AND p.archived_at IS NULL
              AND p.availability_status = 'active'
              AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
         )
       ORDER BY pref.last_discovery_at ASC NULLS FIRST,
                pref.updated_at ASC, pref.tenant_id, pref.user_id
       LIMIT p_limit
       FOR UPDATE OF pref SKIP LOCKED
    ),
    claimed AS (
      UPDATE public.rinovyx_rina_prospect_preferences pref
         SET last_discovery_at = clock_timestamp()
        FROM selected
       WHERE pref.tenant_id = selected.tenant_id
         AND pref.user_id = selected.user_id
       RETURNING pref.tenant_id, pref.user_id, pref.discovery_modes
    )
    SELECT claimed.tenant_id,
           claimed.user_id,
           left(concat_ws(' ', t.name, t.business_description,
             (SELECT string_agg(product_names.name, ' ')
                FROM (
                  SELECT p.name
                    FROM public.products p
                   WHERE p.tenant_id = claimed.tenant_id
                     AND p.archived_at IS NULL
                     AND p.availability_status = 'active'
                     AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
                   ORDER BY p.updated_at DESC, p.product_id
                   LIMIT 8
                ) product_names
             )), 160),
           COALESCE((
             SELECT p.category_code
               FROM public.products p
              WHERE p.tenant_id = claimed.tenant_id
                AND p.archived_at IS NULL
                AND p.availability_status = 'active'
                AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
                AND p.category_code IS NOT NULL
              ORDER BY p.updated_at DESC, p.product_id
              LIMIT 1
           ), 'general'),
           claimed.discovery_modes
      FROM claimed
      JOIN public.tenants t ON t.id = claimed.tenant_id
     ORDER BY claimed.tenant_id, claimed.user_id;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_rina_worker_ingest_prospects(
    p_tenant_id text,
    p_user_id uuid,
    p_signals jsonb
  ) RETURNS TABLE (inserted integer, refreshed integer)
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = on
  AS $function$
  DECLARE
    signal jsonb;
    v_source text;
    v_fingerprint text;
    v_url text;
    v_observed_at timestamptz;
    v_intent text;
    v_category_match text;
    v_can_fulfil boolean;
    v_invitation boolean;
    v_score integer;
    v_priority text;
    v_reasons jsonb;
    v_lead_id uuid;
    v_was_inserted boolean;
    v_inserted integer := 0;
    v_refreshed integer := 0;
  BEGIN
    IF session_user <> 'rinovyx_rina_worker' THEN
      RAISE EXCEPTION 'Rina worker identity required' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = current_user AND rolsuper = false AND rolbypassrls = false
    ) THEN
      RAISE EXCEPTION 'Rina worker function owner must not bypass RLS' USING ERRCODE = '42501';
    END IF;
    IF p_tenant_id IS NULL OR length(btrim(p_tenant_id)) = 0 OR length(p_tenant_id) > 256
       OR p_user_id IS NULL OR p_signals IS NULL OR jsonb_typeof(p_signals) <> 'array'
       OR jsonb_array_length(p_signals) > 100 THEN
      RAISE EXCEPTION 'Invalid Rina worker ingest request' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.rinovyx_rina_prospect_preferences pref
       WHERE pref.tenant_id = p_tenant_id AND pref.user_id = p_user_id AND pref.enabled = true
    ) THEN
      RAISE EXCEPTION 'Rina prospect consent is not active' USING ERRCODE = '42501';
    END IF;

    FOR signal IN SELECT value FROM jsonb_array_elements(p_signals)
    LOOP
      v_source := signal->>'source';
      v_fingerprint := signal->>'fingerprint';
      v_url := signal->>'publicUrl';
      v_observed_at := (signal->>'observedAt')::timestamptz;
      v_intent := signal->>'intent';
      v_category_match := signal->>'categoryMatch';
      v_can_fulfil := (signal->>'sellerCanFulfil')::boolean;
      v_invitation := (signal->>'explicitBusinessContactInvitation')::boolean;
      v_score := (signal->>'score')::integer;
      v_priority := signal->>'priority';
      v_reasons := signal->'reasons';

      IF v_source IS NULL OR v_source NOT IN ('instagram','facebook','tiktok','telegram','linkedin','web','seller_referral')
         OR v_fingerprint IS NULL OR v_fingerprint !~ '^[a-f0-9]{64}$'
         OR v_url IS NULL OR length(v_url) > 2048
         OR v_url !~ '^https://[^/@[:space:]]+([/?#][^[:space:]]*)?$'
         OR v_observed_at IS NULL OR v_observed_at > clock_timestamp() + interval '5 minutes'
         OR v_observed_at < clock_timestamp() - interval '30 days'
         OR v_intent IS NULL OR v_intent NOT IN ('looking_to_buy','asking_for_price','asking_for_recommendation','comparing_options','general_interest','unknown')
         OR v_category_match IS NULL OR v_category_match NOT IN ('exact','adjacent','none')
         OR v_can_fulfil IS NULL OR v_invitation IS NULL
         OR v_score IS NULL OR v_score NOT BETWEEN 0 AND 100
         OR v_priority IS NULL OR v_priority NOT IN ('high','medium','low')
         OR (v_priority = 'high' AND v_score < 70)
         OR (v_priority = 'medium' AND (v_score < 40 OR v_score >= 70))
         OR (v_priority = 'low' AND (v_score < 15 OR v_score >= 40))
         OR v_reasons IS NULL OR jsonb_typeof(v_reasons) <> 'array'
         OR octet_length(v_reasons::text) > 8192 THEN
        RAISE EXCEPTION 'Invalid Rina prospect signal' USING ERRCODE = '22023';
      END IF;

      v_lead_id := gen_random_uuid();
      INSERT INTO public.rinovyx_rina_leads
        (lead_id,tenant_id,user_id,source,source_fingerprint,public_url,observed_at,
         intent,category_match,seller_can_fulfil,explicit_business_contact_invitation,
         score,priority,reasons,review_state,expires_at)
      VALUES
        (v_lead_id,p_tenant_id,p_user_id,v_source,v_fingerprint,v_url,v_observed_at,
         v_intent,v_category_match,v_can_fulfil,v_invitation,v_score,v_priority,v_reasons,
         'pending',clock_timestamp() + interval '30 days')
      ON CONFLICT (tenant_id,user_id,source,source_fingerprint)
      DO UPDATE SET
        public_url = EXCLUDED.public_url,
        observed_at = GREATEST(public.rinovyx_rina_leads.observed_at, EXCLUDED.observed_at),
        intent = EXCLUDED.intent,
        category_match = EXCLUDED.category_match,
        seller_can_fulfil = EXCLUDED.seller_can_fulfil,
        explicit_business_contact_invitation = EXCLUDED.explicit_business_contact_invitation,
        score = EXCLUDED.score,
        priority = EXCLUDED.priority,
        reasons = EXCLUDED.reasons,
        expires_at = EXCLUDED.expires_at,
        updated_at = clock_timestamp()
      WHERE public.rinovyx_rina_leads.review_state = 'pending'
      RETURNING lead_id, (xmax = 0) INTO v_lead_id, v_was_inserted;

      IF FOUND THEN
        IF v_was_inserted THEN
          v_inserted := v_inserted + 1;
          INSERT INTO public.rinovyx_rina_lead_events
            (event_id,tenant_id,user_id,lead_id,actor_user_id,event_type,metadata)
          VALUES (gen_random_uuid(),p_tenant_id,p_user_id,v_lead_id,NULL,'discovered',
              '{"actor_kind":"system_worker","worker":"rina"}'::jsonb);
        ELSE
          v_refreshed := v_refreshed + 1;
        END IF;
      END IF;
    END LOOP;

    RETURN QUERY SELECT v_inserted, v_refreshed;
  END;
  $function$;

  -- Worker-specific RLS policies require the exact dedicated login.
  -- No BYPASSRLS privilege or SECURITY DEFINER escalation is used.
  CREATE POLICY rinovyx_rina_worker_preferences_read
    ON public.rinovyx_rina_prospect_preferences FOR SELECT
    USING (session_user = 'rinovyx_rina_worker' AND enabled = true);

  CREATE POLICY rinovyx_rina_worker_preferences_claim
    ON public.rinovyx_rina_prospect_preferences FOR UPDATE
    USING (session_user = 'rinovyx_rina_worker' AND enabled = true)
    WITH CHECK (session_user = 'rinovyx_rina_worker' AND enabled = true);

  CREATE POLICY rinovyx_rina_worker_tenants_read
    ON public.tenants FOR SELECT
    USING (
      session_user = 'rinovyx_rina_worker'
      AND EXISTS (
        SELECT 1 FROM public.rinovyx_rina_prospect_preferences pref
         WHERE pref.tenant_id = tenants.id AND pref.enabled = true
      )
    );

  CREATE POLICY rinovyx_rina_worker_products_read
    ON public.products FOR SELECT
    USING (
      session_user = 'rinovyx_rina_worker'
      AND EXISTS (
        SELECT 1 FROM public.rinovyx_rina_prospect_preferences pref
         WHERE pref.tenant_id = products.tenant_id AND pref.enabled = true
      )
    );

  CREATE POLICY rinovyx_rina_worker_leads_read
    ON public.rinovyx_rina_leads FOR SELECT
    USING (
      session_user = 'rinovyx_rina_worker' AND review_state = 'pending'
      AND EXISTS (
        SELECT 1 FROM public.rinovyx_rina_prospect_preferences pref
         WHERE pref.tenant_id = rinovyx_rina_leads.tenant_id
           AND pref.user_id = rinovyx_rina_leads.user_id AND pref.enabled = true
      )
    );

  CREATE POLICY rinovyx_rina_worker_leads_insert
    ON public.rinovyx_rina_leads FOR INSERT
    WITH CHECK (
      session_user = 'rinovyx_rina_worker' AND review_state = 'pending'
      AND EXISTS (
        SELECT 1 FROM public.rinovyx_rina_prospect_preferences pref
         WHERE pref.tenant_id = rinovyx_rina_leads.tenant_id
           AND pref.user_id = rinovyx_rina_leads.user_id AND pref.enabled = true
      )
    );

  CREATE POLICY rinovyx_rina_worker_leads_update
    ON public.rinovyx_rina_leads FOR UPDATE
    USING (
      session_user = 'rinovyx_rina_worker' AND review_state = 'pending'
      AND EXISTS (
        SELECT 1 FROM public.rinovyx_rina_prospect_preferences pref
         WHERE pref.tenant_id = rinovyx_rina_leads.tenant_id
           AND pref.user_id = rinovyx_rina_leads.user_id AND pref.enabled = true
      )
    )
    WITH CHECK (
      session_user = 'rinovyx_rina_worker' AND review_state = 'pending'
      AND EXISTS (
        SELECT 1 FROM public.rinovyx_rina_prospect_preferences pref
         WHERE pref.tenant_id = rinovyx_rina_leads.tenant_id
           AND pref.user_id = rinovyx_rina_leads.user_id AND pref.enabled = true
      )
    );

  CREATE POLICY rinovyx_rina_worker_events_insert
    ON public.rinovyx_rina_lead_events FOR INSERT
    WITH CHECK (
      session_user = 'rinovyx_rina_worker'
      AND event_type = 'discovered' AND actor_user_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.rinovyx_rina_prospect_preferences pref
         WHERE pref.tenant_id = rinovyx_rina_lead_events.tenant_id
           AND pref.user_id = rinovyx_rina_lead_events.user_id AND pref.enabled = true
      )
    );

  ALTER TABLE public.rinovyx_rina_lead_events
    ALTER COLUMN actor_user_id DROP NOT NULL;
  ALTER TABLE public.rinovyx_rina_lead_events
    ADD CONSTRAINT rinovyx_rina_lead_events_system_actor
    CHECK (actor_user_id IS NOT NULL OR event_type = 'discovered');

  REVOKE ALL ON FUNCTION public.rinovyx_rina_worker_list_targets(integer) FROM PUBLIC,infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb) FROM PUBLIC,infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  DROP FUNCTION public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb);
  DROP FUNCTION public.rinovyx_rina_worker_list_targets(integer);
  DROP POLICY rinovyx_rina_worker_events_insert ON public.rinovyx_rina_lead_events;
  DROP POLICY rinovyx_rina_worker_leads_update ON public.rinovyx_rina_leads;
  DROP POLICY rinovyx_rina_worker_leads_insert ON public.rinovyx_rina_leads;
  DROP POLICY rinovyx_rina_worker_leads_read ON public.rinovyx_rina_leads;
  DROP POLICY rinovyx_rina_worker_products_read ON public.products;
  DROP POLICY rinovyx_rina_worker_tenants_read ON public.tenants;
  DROP POLICY rinovyx_rina_worker_preferences_claim ON public.rinovyx_rina_prospect_preferences;
  DROP POLICY rinovyx_rina_worker_preferences_read ON public.rinovyx_rina_prospect_preferences;
  ALTER TABLE public.rinovyx_rina_lead_events DROP CONSTRAINT rinovyx_rina_lead_events_system_actor;
  ALTER TABLE public.rinovyx_rina_lead_events ALTER COLUMN actor_user_id SET NOT NULL;
  DROP INDEX public.rinovyx_rina_prospect_worker_rotation_idx;
  ALTER TABLE public.rinovyx_rina_prospect_preferences DROP COLUMN last_discovery_at;
`);
