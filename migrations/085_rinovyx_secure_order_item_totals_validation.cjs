exports.shorthands = undefined;

/**
 * Deferred order-total validation runs after SECURITY DEFINER order writers
 * return. Keep the invariant check privileged and tenant-safe so the runtime
 * role does not need direct SELECT access to orders or order_items.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION public.validate_order_item_totals()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      target_tenant text;
      target_order uuid;
      order_row public.orders%ROWTYPE;
      items_total numeric;
    BEGIN
      IF TG_TABLE_NAME = 'orders' THEN
        target_tenant := NEW.tenant_id;
        target_order := NEW.order_id;
      ELSIF TG_OP = 'DELETE' THEN
        target_tenant := OLD.tenant_id;
        target_order := OLD.order_id;
      ELSE
        target_tenant := NEW.tenant_id;
        target_order := NEW.order_id;
      END IF;

      SELECT *
        INTO order_row
        FROM public.orders
       WHERE tenant_id = target_tenant
         AND order_id = target_order;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      SELECT COALESCE(sum(line_total_minor_units::numeric), 0)
        INTO items_total
        FROM public.order_items
       WHERE tenant_id = target_tenant
         AND order_id = target_order;

      IF items_total <> order_row.subtotal_minor_units::numeric
         OR order_row.total_minor_units <> order_row.subtotal_minor_units THEN
        RAISE EXCEPTION 'Order totals must equal the exact sum of its item snapshots';
      END IF;
      RETURN NULL;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.validate_order_item_totals() FROM PUBLIC, infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 085 is forward-only because the prior invoker-scoped deferred trigger cannot safely validate orders for restricted runtime roles.');
};
