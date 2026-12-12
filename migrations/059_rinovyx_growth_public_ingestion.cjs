exports.shorthands = undefined;

/**
 * Public landing ingestion. Tenant resolution, referral validation and event
 * persistence happen inside a narrowly scoped SECURITY DEFINER function.
 * The API never receives or stores raw IP addresses or raw visitor tokens.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_record_public_growth_touch(
      requested_slug text,
      requested_link_code varchar(24),
      requested_event_id uuid,
      requested_visitor_hash varchar(64),
      requested_landing_path text
    )
    RETURNS boolean
    LANGUAGE plpgsql
    VOLATILE
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      resolved_tenant_id text;
      resolved_channel varchar(32);
      inserted_count integer;
    BEGIN
      IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
         OR requested_event_id IS NULL
         OR requested_visitor_hash IS NULL
         OR requested_visitor_hash !~ '^[a-f0-9]{64}$'
         OR requested_landing_path IS NULL
         OR length(requested_landing_path) NOT BETWEEN 1 AND 2048
         OR requested_landing_path ~ '[[:cntrl:]]'
         OR requested_landing_path !~ '^/'
         OR requested_landing_path LIKE '//%' THEN
        RETURN false;
      END IF;

      SELECT tenant.id INTO resolved_tenant_id
        FROM public.tenants AS tenant
       WHERE tenant.storefront_slug = requested_slug
         AND tenant.storefront_status = 'published'
       LIMIT 1;
      IF resolved_tenant_id IS NULL THEN RETURN false; END IF;

      IF requested_link_code IS NULL THEN
        resolved_channel := 'direct';
      ELSE
        SELECT growth_link.channel INTO resolved_channel
          FROM public.rinovyx_growth_links AS growth_link
         WHERE growth_link.tenant_id = resolved_tenant_id
           AND growth_link.link_code = requested_link_code
           AND growth_link.disabled_at IS NULL
           AND (growth_link.expires_at IS NULL OR growth_link.expires_at > clock_timestamp())
         LIMIT 1;
        IF resolved_channel IS NULL THEN RETURN false; END IF;
      END IF;

      INSERT INTO public.rinovyx_growth_attribution_events
        (event_id, tenant_id, visitor_hash, event_type, channel, link_code, landing_path)
      VALUES
        (requested_event_id, resolved_tenant_id, requested_visitor_hash, 'landing_view',
         resolved_channel, requested_link_code, requested_landing_path)
      ON CONFLICT (event_id) DO NOTHING;

      GET DIAGNOSTICS inserted_count = ROW_COUNT;
      IF inserted_count = 1 THEN RETURN true; END IF;

      RETURN EXISTS (
        SELECT 1
          FROM public.rinovyx_growth_attribution_events AS existing
         WHERE existing.event_id = requested_event_id
           AND existing.tenant_id = resolved_tenant_id
           AND existing.visitor_hash = requested_visitor_hash
           AND existing.event_type = 'landing_view'
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_record_public_growth_touch(text, varchar, uuid, varchar, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_record_public_growth_touch(text, varchar, uuid, varchar, text) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 059 is forward-only to preserve public attribution evidence.');
};
