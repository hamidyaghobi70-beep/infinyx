exports.shorthands = undefined;

/**
 * RINOVYX V1 inventory foundation.
 * NULL stock_quantity means the seller has not enabled quantity tracking.
 * Inventory writes are tenant-scoped through the existing forced-RLS boundary.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.products
      ADD COLUMN stock_quantity integer,
      ADD COLUMN availability_status varchar(20) NOT NULL DEFAULT 'active',
      ADD CONSTRAINT products_stock_quantity_nonnegative
        CHECK (stock_quantity IS NULL OR stock_quantity >= 0),
      ADD CONSTRAINT products_availability_status_check
        CHECK (availability_status IN ('active', 'out_of_stock', 'inactive')),
      ADD CONSTRAINT products_active_stock_consistency
        CHECK (availability_status <> 'active' OR stock_quantity IS NULL OR stock_quantity > 0),
      ADD CONSTRAINT products_out_of_stock_consistency
        CHECK (availability_status <> 'out_of_stock' OR stock_quantity IS NOT DISTINCT FROM 0),
      ADD CONSTRAINT rinovyx_inventory_event_statuses
        CHECK (previous_availability_status IN ('active', 'out_of_stock', 'inactive') AND
               new_availability_status IN ('active', 'out_of_stock', 'inactive'));

    CREATE INDEX products_tenant_available_idx
      ON public.products (tenant_id, availability_status, created_at DESC)
      WHERE archived_at IS NULL;

    CREATE TABLE public.rinovyx_inventory_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      product_id uuid NOT NULL,
      actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      previous_stock_quantity integer,
      new_stock_quantity integer,
      previous_availability_status varchar(20) NOT NULL,
      new_availability_status varchar(20) NOT NULL,
      reason varchar(32) NOT NULL,
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_inventory_event_product_fk
        FOREIGN KEY (tenant_id, product_id)
        REFERENCES public.products(tenant_id, product_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_inventory_event_reason
        CHECK (reason IN ('seller_update', 'stock_recount', 'availability_change')),
      CONSTRAINT rinovyx_inventory_event_previous_stock
        CHECK (previous_stock_quantity IS NULL OR previous_stock_quantity >= 0),
      CONSTRAINT rinovyx_inventory_event_new_stock
        CHECK (new_stock_quantity IS NULL OR new_stock_quantity >= 0)
    );

    CREATE INDEX rinovyx_inventory_events_product_history_idx
      ON public.rinovyx_inventory_events (tenant_id, product_id, occurred_at DESC);

    CREATE FUNCTION public.reject_rinovyx_inventory_event_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX inventory events are append-only'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_inventory_events_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_inventory_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_inventory_event_mutation();

    ALTER TABLE public.rinovyx_inventory_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_inventory_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_inventory_events_tenant_scope
      ON public.rinovyx_inventory_events
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_inventory_events FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_inventory_events TO infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_inventory_event_mutation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 061 is forward-only to preserve inventory history.');
};
