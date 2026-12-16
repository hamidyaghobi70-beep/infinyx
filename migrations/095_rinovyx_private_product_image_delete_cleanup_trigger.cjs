exports.shorthands = undefined;

/**
 * Preserve private product-image objects for asynchronous cleanup when image
 * metadata is removed, including ON DELETE CASCADE from a hard product delete.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION public.rinovyx_enqueue_private_product_image_cleanup()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      INSERT INTO public.rinovyx_private_product_image_cleanup
        (cleanup_id, tenant_id, object_key, status, available_at)
      VALUES
        (gen_random_uuid(), OLD.tenant_id, OLD.object_key, 'pending_delete', clock_timestamp())
      ON CONFLICT (object_key) DO NOTHING;

      RETURN OLD;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_enqueue_private_product_image_cleanup() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_enqueue_private_product_image_cleanup() TO infinyx_app;

    CREATE TRIGGER rinovyx_private_product_image_cleanup_after_delete
      AFTER DELETE ON public.rinovyx_private_product_images
      FOR EACH ROW
      EXECUTE FUNCTION public.rinovyx_enqueue_private_product_image_cleanup();
  `);
};

exports.down = pgm => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS rinovyx_private_product_image_cleanup_after_delete
      ON public.rinovyx_private_product_images;
    DROP FUNCTION IF EXISTS public.rinovyx_enqueue_private_product_image_cleanup();
  `);
};
