exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_seller_activity_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      actor_user_id uuid NOT NULL,
      action_code varchar(48) NOT NULL,
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_seller_activity_action_check CHECK (
        action_code IN (
          'store.profile.updated',
          'storefront.configured',
          'storefront.published',
          'storefront.unpublished',
          'catalogue.product.created',
          'catalogue.product.updated',
          'catalogue.product.archived',
          'catalogue.product.restored',
          'order.created',
          'order.confirmed',
          'order.fulfilled'
        )
      )
    );

    CREATE INDEX rinovyx_seller_activity_tenant_day_idx
      ON public.rinovyx_seller_activity_events
      (tenant_id, ((occurred_at AT TIME ZONE 'UTC')::date));

    CREATE INDEX rinovyx_seller_activity_actor_idx
      ON public.rinovyx_seller_activity_events
      (tenant_id, actor_user_id, occurred_at DESC);

    CREATE FUNCTION public.reject_rinovyx_seller_activity_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX seller activity evidence is append-only';
    END;
    $function$;

    CREATE TRIGGER rinovyx_seller_activity_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_seller_activity_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_seller_activity_mutation();

    REVOKE ALL ON TABLE public.rinovyx_seller_activity_events FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_seller_activity_mutation() FROM PUBLIC, infinyx_app;

    ALTER TABLE public.rinovyx_seller_activity_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_seller_activity_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_seller_activity_tenant_scope
      ON public.rinovyx_seller_activity_events
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    GRANT INSERT, SELECT ON public.rinovyx_seller_activity_events TO infinyx_app;
  `);
};

exports.down = pgm => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      IF EXISTS (SELECT 1 FROM public.rinovyx_seller_activity_events) THEN
        RAISE EXCEPTION 'Refusing to remove seller activity evidence';
      END IF;
    END;
    $preflight$;
    REVOKE ALL ON TABLE public.rinovyx_seller_activity_events FROM infinyx_app, PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_seller_activity_mutation() FROM infinyx_app, PUBLIC;
    DROP TABLE public.rinovyx_seller_activity_events;
    DROP FUNCTION public.reject_rinovyx_seller_activity_mutation();
  `);
};
