exports.shorthands = undefined;

/** Separate seller fulfilment progress from the legacy financial/order status. */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.orders
      ADD COLUMN fulfillment_status varchar(20) NOT NULL DEFAULT 'not_started',
      ADD CONSTRAINT orders_fulfillment_status_check
        CHECK (fulfillment_status IN ('not_started', 'preparing', 'dispatched', 'completed'));

    UPDATE public.orders
       SET fulfillment_status = 'completed'
     WHERE status = 'fulfilled';

    ALTER TABLE public.orders
      ADD CONSTRAINT orders_fulfillment_completed_consistency
        CHECK (fulfillment_status <> 'completed' OR status = 'fulfilled');

    CREATE TABLE public.rinovyx_order_fulfillment_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      previous_status varchar(20) NOT NULL,
      new_status varchar(20) NOT NULL,
      note varchar(500),
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_fulfillment_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_fulfillment_previous_status
        CHECK (previous_status IN ('not_started', 'preparing', 'dispatched', 'completed')),
      CONSTRAINT rinovyx_fulfillment_new_status
        CHECK (new_status IN ('preparing', 'dispatched', 'completed')),
      CONSTRAINT rinovyx_fulfillment_note_length
        CHECK (note IS NULL OR char_length(note) <= 500)
    );

    CREATE INDEX rinovyx_fulfillment_order_history_idx
      ON public.rinovyx_order_fulfillment_events (tenant_id, order_id, occurred_at, event_id);

    CREATE FUNCTION public.reject_rinovyx_fulfillment_event_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX fulfilment events are append-only'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_fulfillment_events_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_fulfillment_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_fulfillment_event_mutation();

    ALTER TABLE public.rinovyx_order_fulfillment_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_fulfillment_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_fulfillment_tenant_scope
      ON public.rinovyx_order_fulfillment_events
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_order_fulfillment_events FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_order_fulfillment_events TO infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_fulfillment_event_mutation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 062 is forward-only to preserve fulfilment history.');
};
