exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      IF to_regclass('public.tenants') IS NULL OR to_regclass('public.products') IS NULL THEN
        RAISE EXCEPTION 'RINOVYX tenant and product tables must exist before capacity enforcement';
      END IF;
      IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_trigger
         WHERE tgname = 'products_active_capacity_guard'
           AND NOT tgisinternal
      ) OR to_regprocedure('public.enforce_free_active_product_capacity()') IS NOT NULL THEN
        RAISE EXCEPTION 'Product capacity guard already exists; refusing unknown schema';
      END IF;
    END;
    $preflight$;

    CREATE FUNCTION public.enforce_free_active_product_capacity()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      active_count integer;
      should_check_capacity boolean := false;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        should_check_capacity := NEW.archived_at IS NULL;
      ELSIF (OLD.archived_at IS NOT NULL AND NEW.archived_at IS NULL) OR
            (OLD.tenant_id IS DISTINCT FROM NEW.tenant_id AND NEW.archived_at IS NULL) THEN
        should_check_capacity := true;
      END IF;

      IF should_check_capacity THEN
        -- A per-tenant row lock serializes concurrent creates and restores.
        PERFORM 1 FROM public.tenants WHERE id = NEW.tenant_id FOR UPDATE;
        SELECT count(*)::integer
          INTO active_count
          FROM public.products
         WHERE tenant_id = NEW.tenant_id
           AND archived_at IS NULL
           AND (TG_OP = 'INSERT' OR product_id <> NEW.product_id);

        IF active_count >= 20 THEN
          RAISE EXCEPTION 'Free stores may have at most 20 active products'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'products_active_capacity_limit';
        END IF;
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER products_active_capacity_guard
      BEFORE INSERT OR UPDATE OF tenant_id, archived_at ON public.products
      FOR EACH ROW EXECUTE FUNCTION public.enforce_free_active_product_capacity();

    REVOKE ALL ON FUNCTION public.enforce_free_active_product_capacity() FROM PUBLIC;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DO $rollback_guard$
    BEGIN
      RAISE EXCEPTION 'Migration 042 is forward-only: rollback would silently remove the approved free-store product capacity boundary';
    END;
    $rollback_guard$;
  `);
};
