exports.shorthands = undefined;

/**
 * Durable, tenant- and user-scoped Rina prospect review queue.
 * Stores public evidence pointers and qualification metadata only; no contact
 * details, private messages, scraped profile data, or automated outreach state.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_rina_leads (
      lead_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      source varchar(32) NOT NULL,
      source_fingerprint varchar(64) NOT NULL,
      public_url text NOT NULL,
      observed_at timestamptz NOT NULL,
      intent varchar(40) NOT NULL,
      category_match varchar(16) NOT NULL,
      seller_can_fulfil boolean NOT NULL,
      explicit_business_contact_invitation boolean NOT NULL DEFAULT false,
      score smallint NOT NULL,
      priority varchar(16) NOT NULL,
      reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
      review_state varchar(16) NOT NULL DEFAULT 'pending',
      reviewed_at timestamptz,
      reviewed_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '30 days'),
      CONSTRAINT rinovyx_rina_leads_source CHECK (source IN ('instagram','facebook','tiktok','telegram','linkedin','web','seller_referral')),
      CONSTRAINT rinovyx_rina_leads_fingerprint CHECK (source_fingerprint ~ '^[a-f0-9]{64}$'),
      CONSTRAINT rinovyx_rina_leads_url CHECK (public_url ~ '^https://'),
      CONSTRAINT rinovyx_rina_leads_intent CHECK (intent IN ('looking_to_buy','asking_for_price','asking_for_recommendation','comparing_options','general_interest','unknown')),
      CONSTRAINT rinovyx_rina_leads_category_match CHECK (category_match IN ('exact','adjacent','none')),
      CONSTRAINT rinovyx_rina_leads_score CHECK (score BETWEEN 0 AND 100),
      CONSTRAINT rinovyx_rina_leads_priority CHECK (priority IN ('high','medium','low','discard')),
      CONSTRAINT rinovyx_rina_leads_reasons CHECK (jsonb_typeof(reasons) = 'array' AND octet_length(reasons::text) <= 8192),
      CONSTRAINT rinovyx_rina_leads_review_state CHECK (review_state IN ('pending','approved','rejected','expired')),
      CONSTRAINT rinovyx_rina_leads_review_metadata CHECK (
        (review_state = 'pending' AND reviewed_at IS NULL AND reviewed_by IS NULL) OR
        (review_state <> 'pending' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)
      ),
      CONSTRAINT rinovyx_rina_leads_expiry CHECK (expires_at > created_at),
      CONSTRAINT rinovyx_rina_leads_unique_signal UNIQUE (tenant_id, user_id, source, source_fingerprint),
      CONSTRAINT rinovyx_rina_leads_tenant_user_id_unique UNIQUE (tenant_id, user_id, lead_id)
    );

    CREATE INDEX rinovyx_rina_leads_review_queue_idx
      ON public.rinovyx_rina_leads (tenant_id, user_id, review_state, score DESC, observed_at DESC);
    CREATE INDEX rinovyx_rina_leads_expiry_idx
      ON public.rinovyx_rina_leads (expires_at)
      WHERE review_state = 'pending';

    CREATE TABLE public.rinovyx_rina_lead_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      user_id uuid NOT NULL,
      lead_id uuid NOT NULL,
      actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      event_type varchar(32) NOT NULL,
      previous_state varchar(16),
      next_state varchar(16),
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_rina_lead_events_lead_scope_fk FOREIGN KEY (tenant_id, user_id, lead_id)\n        REFERENCES public.rinovyx_rina_leads(tenant_id, user_id, lead_id) ON DELETE RESTRICT,\n      CONSTRAINT rinovyx_rina_lead_events_type CHECK (event_type IN ('discovered','review_approved','review_rejected','expired')), 
      CONSTRAINT rinovyx_rina_lead_events_metadata CHECK (jsonb_typeof(metadata) = 'object' AND octet_length(metadata::text) <= 4096)
    );
    CREATE INDEX rinovyx_rina_lead_events_history_idx
      ON public.rinovyx_rina_lead_events (tenant_id, user_id, lead_id, created_at);

    CREATE FUNCTION public.reject_rinovyx_rina_lead_event_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX Rina lead events are append-only'
        USING ERRCODE = '23514';
    END;
    $function$;
    CREATE TRIGGER rinovyx_rina_lead_events_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_rina_lead_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_rina_lead_event_mutation();

    ALTER TABLE public.rinovyx_rina_leads ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_rina_leads FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_rina_leads_owner_scope
      ON public.rinovyx_rina_leads
      USING (
        tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
        AND user_id::text IS NOT DISTINCT FROM NULLIF(current_setting('app.user_id', true), '')
      )
      WITH CHECK (
        tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
        AND user_id::text IS NOT DISTINCT FROM NULLIF(current_setting('app.user_id', true), '')
      );

    ALTER TABLE public.rinovyx_rina_lead_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_rina_lead_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_rina_lead_events_owner_scope
      ON public.rinovyx_rina_lead_events
      USING (
        tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
        AND user_id::text IS NOT DISTINCT FROM NULLIF(current_setting('app.user_id', true), '')
      )
      WITH CHECK (
        tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
        AND user_id::text IS NOT DISTINCT FROM NULLIF(current_setting('app.user_id', true), '')
      );

    REVOKE ALL ON public.rinovyx_rina_leads FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_rina_lead_events FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE ON public.rinovyx_rina_leads TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_rina_lead_events TO infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_rina_lead_event_mutation() FROM PUBLIC, infinyx_app;
  `);
};

exports.down = pgm => {
  pgm.sql(`
    REVOKE ALL ON public.rinovyx_rina_lead_events FROM infinyx_app;
    REVOKE ALL ON public.rinovyx_rina_leads FROM infinyx_app;
    DROP TABLE public.rinovyx_rina_lead_events;
    DROP TABLE public.rinovyx_rina_leads;
    DROP FUNCTION public.reject_rinovyx_rina_lead_event_mutation();
  `);
};
