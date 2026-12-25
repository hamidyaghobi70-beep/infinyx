exports.shorthands = undefined;

/**
 * Database-enforced aggregate image quota. The trigger is the final guard
 * even if an application code path writes image metadata without the API
 * preflight. It serializes per-tenant writes with the same advisory key used
 * by the API and excludes the replaced product asset from the calculation.
 */
exports.up = pgm => pgm.sql(`
  CREATE FUNCTION public.rinovyx_enforce_private_product_image_store_quota()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path=pg_catalog,public
  SET row_security=on
  AS $function$
  DECLARE
    used_bytes bigint;
  BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(NEW.tenant_id, 0)
    );

    IF TG_OP = 'UPDATE' THEN
      SELECT COALESCE(SUM(image.byte_size), 0)
        INTO used_bytes
        FROM public.rinovyx_private_product_images AS image
       WHERE image.tenant_id = NEW.tenant_id
         AND image.asset_id <> OLD.asset_id;
    ELSE
      SELECT COALESCE(SUM(image.byte_size), 0)
        INTO used_bytes
        FROM public.rinovyx_private_product_images AS image
       WHERE image.tenant_id = NEW.tenant_id
         AND image.product_id <> NEW.product_id;
    END IF;

    IF used_bytes + NEW.byte_size > 104857600 THEN
      RAISE EXCEPTION 'RINOVYX store product-image quota exceeded'
        USING ERRCODE = '23514',
              CONSTRAINT = 'rinovyx_private_product_image_store_quota';
    END IF;

    RETURN NEW;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_enforce_private_product_image_store_quota() FROM PUBLIC;

  CREATE TRIGGER rinovyx_private_product_image_store_quota
    BEFORE INSERT OR UPDATE OF tenant_id, product_id, byte_size
    ON public.rinovyx_private_product_images
    FOR EACH ROW
    EXECUTE FUNCTION public.rinovyx_enforce_private_product_image_store_quota();
`);

exports.down = () => {
  throw new Error('Migration 195 is forward-only: image quota enforcement must not be silently removed.');
};
