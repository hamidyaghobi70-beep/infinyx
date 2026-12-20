exports.shorthands = undefined;

/**
 * Publishes the founder-approved eight-category V1 taxonomy and the immutable
 * flat 7% buyer-deposit / seller-commission policy. Historical categories,
 * policies and order snapshots remain readable; only new product writes are
 * restricted by the application allow-list.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.rinovyx_commission_category_rates
      DROP CONSTRAINT rinovyx_commission_category_code_check;
    ALTER TABLE public.rinovyx_commission_category_rates
      ADD CONSTRAINT rinovyx_commission_category_code_check CHECK (category_code IN (
        'jewelry_accessories', 'apparel', 'bags_shoes', 'apparel_bags_shoes',
        'decor_handicrafts_art', 'cosmetics_personal_care', 'home_kitchen',
        'furniture_large_appliances', 'toys_children', 'books_stationery_cultural',
        'food_home_made', 'tools_equipment_parts', 'mobile_computer_electronics',
        'home_kitchen_decor', 'handicrafts_art', 'beauty_personal_care',
        'food_grocery', 'books_stationery'
      ));

    ALTER TABLE public.products
      DROP CONSTRAINT products_category_code_check;
    ALTER TABLE public.products
      ADD CONSTRAINT products_category_code_check CHECK (
        category_code IS NULL OR category_code IN (
          'jewelry_accessories', 'apparel', 'bags_shoes', 'apparel_bags_shoes',
          'decor_handicrafts_art', 'cosmetics_personal_care', 'home_kitchen',
          'furniture_large_appliances', 'toys_children', 'books_stationery_cultural',
          'food_home_made', 'tools_equipment_parts', 'mobile_computer_electronics',
          'home_kitchen_decor', 'handicrafts_art', 'beauty_personal_care',
          'food_grocery', 'books_stationery'
        )
      );

    -- Normalize supported legacy product taxonomy codes. Historical order-item
    -- snapshots are deliberately not rewritten.
    UPDATE public.products
    SET category_code = CASE
      WHEN category_code = 'apparel' THEN 'apparel_bags_shoes'
      WHEN category_code = 'bags_shoes' THEN 'apparel_bags_shoes'
      WHEN category_code = 'decor_handicrafts_art' THEN 'handicrafts_art'
      WHEN category_code = 'cosmetics_personal_care' THEN 'beauty_personal_care'
      WHEN category_code = 'home_kitchen' THEN 'home_kitchen_decor'
      WHEN category_code = 'food_home_made' THEN 'food_grocery'
      WHEN category_code = 'books_stationery_cultural' THEN 'books_stationery'
      ELSE category_code
    END
    WHERE category_code IN (
      'apparel', 'bags_shoes', 'decor_handicrafts_art', 'cosmetics_personal_care',
      'home_kitchen', 'food_home_made', 'books_stationery_cultural'
    );

    ALTER TABLE public.order_items
      DROP CONSTRAINT order_items_commission_category_check;
    ALTER TABLE public.order_items
      ADD CONSTRAINT order_items_commission_category_check CHECK (
        category_code IS NULL OR category_code IN (
          'jewelry_accessories', 'apparel', 'bags_shoes', 'apparel_bags_shoes',
          'decor_handicrafts_art', 'cosmetics_personal_care', 'home_kitchen',
          'furniture_large_appliances', 'toys_children', 'books_stationery_cultural',
          'food_home_made', 'tools_equipment_parts', 'mobile_computer_electronics',
          'home_kitchen_decor', 'handicrafts_art', 'beauty_personal_care',
          'food_grocery', 'books_stationery'
        )
      );

    INSERT INTO public.rinovyx_commission_policy_versions
      (policy_version, title, terms_digest, effective_at)
    VALUES (
      'rinovyx-flat-7-percent-eight-categories-v1',
      'RINOVYX V1 7 percent buyer deposit and seller commission — eight categories',
      '04a190e74c3faa4204def0c3f1e4dd7f888a8873470020d69a181047de257ec7',
      '2026-12-20T08:47:00Z'
    );

    INSERT INTO public.rinovyx_commission_category_rates
      (policy_version, category_code, rate_bps)
    VALUES
      ('rinovyx-flat-7-percent-eight-categories-v1', 'apparel_bags_shoes', 700),
      ('rinovyx-flat-7-percent-eight-categories-v1', 'jewelry_accessories', 700),
      ('rinovyx-flat-7-percent-eight-categories-v1', 'home_kitchen_decor', 700),
      ('rinovyx-flat-7-percent-eight-categories-v1', 'handicrafts_art', 700),
      ('rinovyx-flat-7-percent-eight-categories-v1', 'beauty_personal_care', 700),
      ('rinovyx-flat-7-percent-eight-categories-v1', 'food_grocery', 700),
      ('rinovyx-flat-7-percent-eight-categories-v1', 'toys_children', 700),
      ('rinovyx-flat-7-percent-eight-categories-v1', 'books_stationery', 700);

    CREATE OR REPLACE FUNCTION public.rinovyx_get_public_marketplace_catalogue(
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
      allowed_categories constant text[] := ARRAY[
        'apparel_bags_shoes',
        'jewelry_accessories',
        'home_kitchen_decor',
        'handicrafts_art',
        'beauty_personal_care',
        'food_grocery',
        'toys_children',
        'books_stationery'
      ];
    BEGIN
      IF requested_search IS NOT NULL AND length(requested_search) > 100 THEN
        RAISE EXCEPTION 'Marketplace search query is too long' USING ERRCODE = '22023';
      END IF;
      IF requested_category IS NOT NULL AND NOT (requested_category = ANY(allowed_categories)) THEN
        RAISE EXCEPTION 'Marketplace category is not enabled in V1' USING ERRCODE = '22023';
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
          AND p.category_code = ANY(allowed_categories)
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
          FROM (SELECT DISTINCT category_code FROM eligible_products) AS category_list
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
      'Public read-only marketplace projection. Exposes only the eight approved RINOVYX V1 categories, published stores and active in-stock products; no private seller or buyer data.';
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 114 is forward-only: it publishes immutable commission policy and category compatibility rules. Use a reviewed forward migration.'
  );
};
