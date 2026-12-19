exports.shorthands = undefined;

/**
 * Read-only, paginated cross-store catalogue for the public RINOVYX marketplace.
 * Only published stores and explicitly active, in-stock products are exposed.
 * The function returns a deliberately small public projection and accepts no
 * tenant identifier from the caller.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_get_public_marketplace_catalogue(
      requested_search text,
      requested_category text,
      requested_limit integer,
      requested_offset integer
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      result jsonb;
    BEGIN
      IF requested_search IS NOT NULL AND length(requested_search) > 100 THEN
        RAISE EXCEPTION 'Marketplace search query is too long' USING ERRCODE = '22023';
      END IF;
      IF requested_category IS NOT NULL AND length(requested_category) > 64 THEN
        RAISE EXCEPTION 'Marketplace category is too long' USING ERRCODE = '22023';
      END IF;
      IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 48
         OR requested_offset IS NULL OR requested_offset NOT BETWEEN 0 AND 1000000 THEN
        RAISE EXCEPTION 'Marketplace pagination is outside the permitted range' USING ERRCODE = '22023';
      END IF;

      WITH eligible_products AS (
        SELECT
          p.product_id,
          p.name AS product_name,
          p.description AS product_description,
          p.category_code,
          p.price_minor_units,
          t.currency_code,
          t.currency_minor_unit_exponent,
          t.storefront_slug,
          t.name AS store_name,
          p.created_at
        FROM public.products AS p
        JOIN public.tenants AS t ON t.id = p.tenant_id
        WHERE t.storefront_status = 'published'
          AND t.storefront_slug IS NOT NULL
          AND p.archived_at IS NULL
          AND p.availability_status = 'active'
          AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
      ),
      visible_products AS (
        SELECT *
        FROM eligible_products
        WHERE (requested_category IS NULL OR category_code = requested_category)
          AND (
            requested_search IS NULL OR btrim(requested_search) = ''
            OR product_name ILIKE '%' || btrim(requested_search) || '%'
            OR COALESCE(product_description, '') ILIKE '%' || btrim(requested_search) || '%'
            OR store_name ILIKE '%' || btrim(requested_search) || '%'
          )
      ),
      page AS (
        SELECT * FROM visible_products
        ORDER BY created_at DESC, product_id DESC
        LIMIT requested_limit OFFSET requested_offset
      )
      SELECT jsonb_build_object(
        'items', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'productId', product_id::text,
            'name', product_name,
            'description', product_description,
            'categoryCode', category_code,
            'priceMinorUnits', price_minor_units::text,
            'currencyCode', currency_code,
            'currencyMinorUnitExponent', currency_minor_unit_exponent,
            'storeSlug', storefront_slug,
            'storeName', store_name
          ) ORDER BY created_at DESC, product_id DESC)
          FROM page
        ), '[]'::jsonb),
        'total', (SELECT count(*) FROM visible_products),
        'categories', COALESCE((
          SELECT jsonb_agg(category_code ORDER BY category_code)
          FROM (SELECT DISTINCT category_code FROM eligible_products WHERE category_code IS NOT NULL) AS category_list
        ), '[]'::jsonb),
        'limit', requested_limit,
        'offset', requested_offset
      ) INTO result;

      RETURN result;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_public_marketplace_catalogue(text, text, integer, integer) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_marketplace_catalogue(text, text, integer, integer) TO infinyx_app;

    COMMENT ON FUNCTION public.rinovyx_get_public_marketplace_catalogue(text, text, integer, integer) IS
      'Public read-only marketplace projection. Returns published stores and active in-stock products only; no private seller or buyer data.';
  `);
};

exports.down = pgm => {
  pgm.sql(`
    REVOKE ALL ON FUNCTION public.rinovyx_get_public_marketplace_catalogue(text, text, integer, integer) FROM infinyx_app;
    DROP FUNCTION public.rinovyx_get_public_marketplace_catalogue(text, text, integer, integer);
  `);
};
