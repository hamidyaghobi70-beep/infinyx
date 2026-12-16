exports.shorthands = undefined;

/**
 * RINOVYX Growth Engine V1 persistence foundation.
 * Tenant-owned referral links and pseudonymous, append-only attribution events.
 * No public write grants or reward settlement are enabled by this migration.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_growth_links (
      link_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      link_code varchar(24) NOT NULL,
      link_kind varchar(24) NOT NULL,
      channel varchar(32) NOT NULL,
      created_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      referrer_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
      product_id uuid,
      campaign_code varchar(24),
      disabled_at timestamptz,
      expires_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_growth_link_code_shape CHECK (link_code ~ '^[A-F0-9]{16,24}$'),
      CONSTRAINT rinovyx_growth_link_kind_check CHECK (
        link_kind IN ('store', 'product', 'customer_invite', 'seller_invite', 'campaign')
      ),
      CONSTRAINT rinovyx_growth_channel_check CHECK (
        channel IN ('seller_social', 'smart_marketing_agent', 'platform_discovery',
                    'search_engine', 'customer_referral', 'seller_referral', 'partner', 'offline_qr')
      ),
      CONSTRAINT rinovyx_growth_product_link_check CHECK (
        (link_kind = 'product' AND product_id IS NOT NULL)
        OR (link_kind <> 'product' AND product_id IS NULL)
      ),
      CONSTRAINT rinovyx_growth_campaign_link_check CHECK (
        (link_kind = 'campaign' AND campaign_code IS NOT NULL)
        OR (link_kind <> 'campaign' AND campaign_code IS NULL)
      ),
      CONSTRAINT rinovyx_growth_campaign_code_shape CHECK (
        campaign_code IS NULL OR campaign_code ~ '^[A-F0-9]{10,24}$'
      ),
      CONSTRAINT rinovyx_growth_expiry_check CHECK (expires_at IS NULL OR expires_at > created_at),
      UNIQUE (tenant_id, link_code),
      UNIQUE (tenant_id, link_id)
    );

    CREATE INDEX rinovyx_growth_links_tenant_created_idx
      ON public.rinovyx_growth_links (tenant_id, created_at DESC);
    CREATE INDEX rinovyx_growth_links_active_code_idx
      ON public.rinovyx_growth_links (link_code)
      WHERE disabled_at IS NULL;

    CREATE TABLE public.rinovyx_growth_attribution_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      visitor_hash varchar(64) NOT NULL,
      event_type varchar(24) NOT NULL,
      channel varchar(32) NOT NULL,
      link_code varchar(24),
      landing_path varchar(2048),
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_growth_event_visitor_hash_shape CHECK (visitor_hash ~ '^[a-f0-9]{64}$'),
      CONSTRAINT rinovyx_growth_event_type_check CHECK (
        event_type IN ('landing_view', 'signup_completed', 'order_completed')
      ),
      CONSTRAINT rinovyx_growth_event_channel_check CHECK (
        channel IN ('seller_social', 'smart_marketing_agent', 'platform_discovery',
                    'search_engine', 'customer_referral', 'seller_referral', 'partner', 'offline_qr', 'direct')
      ),
      CONSTRAINT rinovyx_growth_event_landing_path_check CHECK (
        landing_path IS NULL OR (length(landing_path) BETWEEN 1 AND 2048 AND landing_path !~ '[[:cntrl:]]')
      ),
      CONSTRAINT rinovyx_growth_event_link_fk FOREIGN KEY (tenant_id, link_code)
        REFERENCES public.rinovyx_growth_links(tenant_id, link_code) ON DELETE RESTRICT,
      UNIQUE (tenant_id, event_id)
    );

    CREATE INDEX rinovyx_growth_events_visitor_history_idx
      ON public.rinovyx_growth_attribution_events (tenant_id, visitor_hash, occurred_at, event_id);
    CREATE INDEX rinovyx_growth_events_channel_history_idx
      ON public.rinovyx_growth_attribution_events (tenant_id, channel, occurred_at DESC);

    CREATE FUNCTION public.reject_rinovyx_growth_event_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX growth attribution events are append-only'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_growth_events_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_growth_attribution_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_growth_event_mutation();

    ALTER TABLE public.rinovyx_growth_links ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_growth_links FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_growth_links_tenant_scope
      ON public.rinovyx_growth_links
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_growth_attribution_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_growth_attribution_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_growth_events_tenant_scope
      ON public.rinovyx_growth_attribution_events
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_growth_links FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_growth_attribution_events FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_growth_links TO infinyx_app;
    GRANT UPDATE (disabled_at) ON public.rinovyx_growth_links TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_growth_attribution_events TO infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_growth_event_mutation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 058 is forward-only to preserve referral link and attribution evidence.');
};
