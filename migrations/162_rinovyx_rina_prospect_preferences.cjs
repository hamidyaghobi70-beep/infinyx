exports.shorthands = undefined;

/**
 * Explicit seller consent for Rina's two public-source prospect discovery tracks.
 * Disabled by default; this stores preferences only, never provider credentials.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_rina_prospect_preferences (
    tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    enabled boolean NOT NULL DEFAULT false,
    discovery_modes text[] NOT NULL DEFAULT ARRAY['related_pages','buyer_intent']::text[],
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id,user_id),
    CONSTRAINT rinovyx_rina_prospect_modes_nonempty CHECK (
      cardinality(discovery_modes) BETWEEN 1 AND 2 AND
      discovery_modes <@ ARRAY['related_pages','buyer_intent']::text[] AND
      array_position(discovery_modes,NULL) IS NULL AND
      cardinality(discovery_modes) = (
        SELECT count(DISTINCT mode) FROM unnest(discovery_modes) AS item(mode)
      )
    )
  );

  CREATE INDEX rinovyx_rina_prospect_enabled_idx
    ON public.rinovyx_rina_prospect_preferences (tenant_id,updated_at)
    WHERE enabled = true;

  ALTER TABLE public.rinovyx_rina_prospect_preferences ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_rina_prospect_preferences FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_rina_prospect_preferences_owner_scope
    ON public.rinovyx_rina_prospect_preferences
    USING (
      tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id',true),'')
      AND user_id::text IS NOT DISTINCT FROM NULLIF(current_setting('app.user_id',true),'')
    )
    WITH CHECK (
      tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id',true),'')
      AND user_id::text IS NOT DISTINCT FROM NULLIF(current_setting('app.user_id',true),'')
    );

  REVOKE ALL ON public.rinovyx_rina_prospect_preferences FROM PUBLIC;
  GRANT SELECT,INSERT,UPDATE ON public.rinovyx_rina_prospect_preferences TO infinyx_app;
`);

exports.down = pgm => {
  pgm.sql(`
    REVOKE ALL ON public.rinovyx_rina_prospect_preferences FROM PUBLIC,infinyx_app;
    DROP TABLE public.rinovyx_rina_prospect_preferences;
  `);
};
