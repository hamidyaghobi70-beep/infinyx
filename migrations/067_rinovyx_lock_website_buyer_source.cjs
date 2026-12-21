exports.shorthands = undefined;

/**
 * Prevents a seller from reclassifying a website-originated buyer as a manual
 * customer to bypass the private-contact redaction trigger.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION public.rinovyx_keep_website_buyer_private()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF OLD.source = 'website' THEN
        NEW.source := 'website';
        NEW.name := 'خریدار خصوصی';
        NEW.email := NULL;
        NEW.phone := NULL;
        NEW.notes := NULL;
      END IF;
      RETURN NEW;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_keep_website_buyer_private() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 067 is forward-only to preserve buyer privacy enforcement.');
};
