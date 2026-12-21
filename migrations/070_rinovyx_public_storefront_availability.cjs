exports.shorthands = undefined;

/**
 * Public storefronts expose only products that are explicitly active and have
 * available tracked stock. Public SQL execution is restricted to the backend
 * runtime role; the HTTP layer remains responsible for rate limits and policy.
 */
exports.up = pgm => {
  pgm.sql(`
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

    REVOKE ALL ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb, text, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb, text, text) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 070 is forward-only because public availability and function grants are security boundaries.');
};
