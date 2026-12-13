exports.shorthands = undefined;

/**
 * Prevents storefront buyer notes (which may contain delivery instructions or
 * other sensitive data) from being copied into seller-visible order records.
 * Website order origin is immutable to prevent the rule being bypassed.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_keep_storefront_order_notes_private()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF TG_OP = 'UPDATE' AND OLD.order_origin = 'storefront' THEN
        NEW.order_origin := 'storefront';
      END IF;
      IF NEW.order_origin = 'storefront' THEN
        NEW.notes := NULL;
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_keep_storefront_order_notes_private
      BEFORE INSERT OR UPDATE ON public.orders
      FOR EACH ROW
      EXECUTE FUNCTION public.rinovyx_keep_storefront_order_notes_private();

    REVOKE ALL ON FUNCTION public.rinovyx_keep_storefront_order_notes_private() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 068 is forward-only to preserve storefront buyer privacy.');
};
