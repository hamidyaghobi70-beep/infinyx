exports.shorthands = undefined;

/**
 * Adds a seller-controlled public city label while keeping direct contact
 * channels private. Public storefront data is intentionally limited to the
 * store identity, city and published catalogue.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.tenants
      ADD COLUMN business_city varchar(100);

    ALTER TABLE public.tenants
      ADD CONSTRAINT tenants_business_city_shape
      CHECK (
        business_city IS NULL OR
        (business_city = btrim(business_city)
         AND char_length(business_city) BETWEEN 1 AND 100
         AND business_city !~ '[[:cntrl:]]')
      );

    CREATE OR REPLACE FUNCTION public.rinovyx_get_public_storefront(requested_slug text)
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
        'businessCity', t.business_city,
        'timezone', t.timezone,
        'currencyCode', t.currency_code,
        'currencyMinorUnitExponent', t.currency_minor_unit_exponent,
        'products', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'productId', p.product_id::text,
            'name', p.name,
            'description', p.description,
            'categoryCode', p.category_code,
            'priceMinorUnits', p.price_minor_units::text,
            'currencyCode', t.currency_code,
            'currencyMinorUnitExponent', t.currency_minor_unit_exponent
          ) ORDER BY p.created_at DESC, p.product_id DESC)
          FROM public.products p
          WHERE p.tenant_id = t.id
            AND p.archived_at IS NULL
            AND p.availability_status = 'active'
            AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
        ), '[]'::jsonb)
      )
      FROM public.tenants t
      WHERE t.storefront_slug = requested_slug
        AND t.storefront_status = 'published'
      LIMIT 1;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_public_storefront(text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_storefront(text) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 141 is forward-only: public contact fields must not be restored to storefront responses.');
};
