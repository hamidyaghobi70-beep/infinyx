exports.shorthands = undefined;

/**
 * Narrow SECURITY DEFINER read for public storefront product images.
 * The underlying object bucket and image table remain private; callers receive
 * only metadata for an image whose storefront and product are currently public.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_get_public_product_image(
      p_storefront_slug text,
      p_product_id uuid
    )
    RETURNS TABLE (
      object_key text,
      content_type text,
      byte_size bigint,
      sha256 bytea
    )
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
      SELECT
        image.object_key::text,
        image.content_type::text,
        image.byte_size::bigint,
        image.sha256::bytea
      FROM public.tenants AS store
      JOIN public.products AS product
        ON product.tenant_id = store.id
      JOIN public.rinovyx_private_product_images AS image
        ON image.tenant_id = product.tenant_id
       AND image.product_id = product.product_id
      WHERE store.storefront_slug = p_storefront_slug
        AND store.storefront_status = 'published'
        AND product.product_id = p_product_id
        AND product.archived_at IS NULL
        AND product.availability_status IN ('active', 'out_of_stock')
      LIMIT 1
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_public_product_image(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_product_image(text, uuid) TO infinyx_app;
  `);
};

exports.down = pgm => {
  pgm.sql(`
    REVOKE ALL ON FUNCTION public.rinovyx_get_public_product_image(text, uuid) FROM infinyx_app;
    DROP FUNCTION public.rinovyx_get_public_product_image(text, uuid);
  `);
};
