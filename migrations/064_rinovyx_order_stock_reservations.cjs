exports.shorthands = undefined;

/**
 * Atomically reserves tracked stock when a seller confirms an order and releases
 * it if the confirmed order is cancelled. Untracked products (NULL quantity)
 * retain their existing unlimited-stock semantics.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.rinovyx_inventory_events
      DROP CONSTRAINT rinovyx_inventory_event_reason,
      ADD CONSTRAINT rinovyx_inventory_event_reason
        CHECK (reason IN (
          'seller_update', 'stock_recount', 'availability_change',
          'order_reservation', 'order_release'
        ));

    CREATE TABLE public.rinovyx_order_stock_reservations (
      reservation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      product_id uuid NOT NULL,
      quantity integer NOT NULL CHECK (quantity > 0),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      released_at timestamptz,
      CONSTRAINT rinovyx_order_stock_reservation_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_stock_reservation_product_fk
        FOREIGN KEY (tenant_id, product_id)
        REFERENCES public.products(tenant_id, product_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_stock_reservation_unique
        UNIQUE (tenant_id, order_id, product_id)
    );

    CREATE INDEX rinovyx_order_stock_reservations_active_idx
      ON public.rinovyx_order_stock_reservations (tenant_id, order_id, product_id)
      WHERE released_at IS NULL;

    ALTER TABLE public.rinovyx_order_stock_reservations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_stock_reservations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_order_stock_reservations_tenant_scope
      ON public.rinovyx_order_stock_reservations
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_order_stock_reservations FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE ON public.rinovyx_order_stock_reservations TO infinyx_app;
    REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_stock_reservations FROM infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 064 is forward-only to preserve stock reservation and release history.');
};
