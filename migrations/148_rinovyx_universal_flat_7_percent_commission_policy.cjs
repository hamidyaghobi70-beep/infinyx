exports.shorthands = undefined;

/**
 * Enforces the founder-approved 7% commission invariant for all categories
 * added after this migration. Historical rates and snapshots remain immutable.
 */
exports.up = pgm => pgm.sql(`
  ALTER TABLE public.rinovyx_commission_category_rates
    ALTER COLUMN rate_bps SET DEFAULT 700;
  ALTER TABLE public.rinovyx_commission_category_rates
    DROP CONSTRAINT rinovyx_commission_category_code_check;
  ALTER TABLE public.rinovyx_commission_category_rates
    ADD CONSTRAINT rinovyx_commission_category_code_check
      CHECK (category_code ~ '^[a-z][a-z0-9_]{0,62}[a-z0-9]$');

  CREATE FUNCTION public.enforce_rinovyx_universal_commission_rate()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    IF NEW.rate_bps IS DISTINCT FROM 700
       OR NEW.policy_version NOT LIKE 'rinovyx-flat-7-percent-universal-categories-%' THEN
      RAISE EXCEPTION 'Every newly published RINOVYX category commission rate must use the universal seven-percent policy family and exactly 700 basis points'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_universal_commission_rate_insert
    BEFORE INSERT ON public.rinovyx_commission_category_rates
    FOR EACH ROW EXECUTE FUNCTION public.enforce_rinovyx_universal_commission_rate();

  CREATE FUNCTION public.validate_rinovyx_order_item_commission_rate()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE approved_rate integer;
  BEGIN
    IF NEW.category_code IS NULL
       AND NEW.commission_rate_bps IS NULL
       AND NEW.commission_policy_version IS NULL THEN
      RETURN NEW;
    END IF;
    SELECT rate_bps INTO approved_rate
      FROM public.rinovyx_commission_category_rates
     WHERE policy_version = NEW.commission_policy_version
       AND category_code = NEW.category_code;
    IF NOT FOUND OR NEW.commission_rate_bps IS DISTINCT FROM approved_rate THEN
      RAISE EXCEPTION 'Order item commission snapshot must match its immutable approved category rate'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_order_item_commission_rate_validate
    BEFORE INSERT OR UPDATE OF category_code, commission_rate_bps, commission_policy_version
    ON public.order_items
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_order_item_commission_rate();

  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-flat-7-percent-universal-categories-v3',
    'RINOVYX V1 universal 7 percent commission — current and future categories',
    'a6b3e79572299da0a16fb16c7629872f59197c12a729f1d693d3e3fb49c9ecd3',
    clock_timestamp()
  );

  INSERT INTO public.rinovyx_commission_category_rates
    (policy_version, category_code, rate_bps)
  VALUES
    ('rinovyx-flat-7-percent-universal-categories-v3', 'apparel_bags_shoes', 700),
    ('rinovyx-flat-7-percent-universal-categories-v3', 'jewelry_accessories', 700),
    ('rinovyx-flat-7-percent-universal-categories-v3', 'home_kitchen_decor', 700),
    ('rinovyx-flat-7-percent-universal-categories-v3', 'handicrafts_art', 700),
    ('rinovyx-flat-7-percent-universal-categories-v3', 'beauty_personal_care', 700),
    ('rinovyx-flat-7-percent-universal-categories-v3', 'food_grocery', 700),
    ('rinovyx-flat-7-percent-universal-categories-v3', 'toys_children', 700),
    ('rinovyx-flat-7-percent-universal-categories-v3', 'books_stationery', 700);
`);

exports.down = () => {
  throw new Error('Migration 148 is forward-only: universal 7% enforcement and seller acceptance history must remain immutable.');
};
