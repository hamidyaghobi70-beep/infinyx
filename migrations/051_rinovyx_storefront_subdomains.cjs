exports.shorthands = undefined;

/**
 * Storefront subdomain identity. Additive only; no DNS, TLS, hosting, publishing
 * or production migration is performed by this source change.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.tenants
      ADD COLUMN storefront_slug varchar(40),
      ADD COLUMN storefront_status varchar(16) NOT NULL DEFAULT 'draft',
      ADD COLUMN storefront_published_at timestamptz,
      ADD CONSTRAINT tenants_storefront_slug_shape CHECK (
        storefront_slug IS NULL OR (
          storefront_slug = lower(storefront_slug)
          AND storefront_slug ~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
          AND storefront_slug NOT IN (
            'www', 'app', 'api', 'admin', 'support', 'mail', 'static', 'cdn', 'status', 'auth'
          )
        )
      ),
      ADD CONSTRAINT tenants_storefront_status_shape CHECK (
        storefront_status IN ('draft', 'published', 'suspended')
      ),
      ADD CONSTRAINT tenants_storefront_publish_consistency CHECK (
        (storefront_status = 'published' AND storefront_slug IS NOT NULL AND storefront_published_at IS NOT NULL)
        OR (storefront_status <> 'published' AND storefront_published_at IS NULL)
      );

    CREATE UNIQUE INDEX tenants_storefront_slug_unique
      ON public.tenants (storefront_slug)
      WHERE storefront_slug IS NOT NULL;

    COMMENT ON COLUMN public.tenants.storefront_slug IS
      'Unique public store label; served as slug.rinovyx.ir after wildcard DNS and TLS are explicitly configured.';
    COMMENT ON COLUMN public.tenants.storefront_status IS
      'Public storefront lifecycle. Draft is private; only published stores are publicly resolvable.';

    CREATE FUNCTION public.rinovyx_get_public_storefront(requested_slug text)
    RETURNS jsonb
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
      SELECT jsonb_build_object(
        'slug', t.storefront_slug,
        'name', t.name,
        'businessDescription', t.business_description,
        'publicBusinessEmail', t.public_business_email,
        'publicBusinessPhone', t.public_business_phone,
        'websiteUrl', t.website_url,
        'timezone', t.timezone,
        'currencyCode', t.currency_code,
        'currencyMinorUnitExponent', t.currency_minor_unit_exponent,
        'products', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'productId', p.product_id::text,
            'name', p.name,
            'description', p.description,
            'sku', p.sku,
            'categoryCode', p.category_code,
            'priceMinorUnits', p.price_minor_units::text,
            'currencyCode', t.currency_code,
            'currencyMinorUnitExponent', t.currency_minor_unit_exponent
          ) ORDER BY p.created_at DESC, p.product_id DESC)
          FROM public.products p
          WHERE p.tenant_id = t.id AND p.archived_at IS NULL
        ), '[]'::jsonb)
      )
      FROM public.tenants t
      WHERE t.storefront_slug = requested_slug
        AND t.storefront_status = 'published'
      LIMIT 1;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_public_storefront(text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_storefront(text) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 051 is forward-only to preserve published storefront identity history.');
};
