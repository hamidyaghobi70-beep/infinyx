exports.shorthands = undefined;

/**
 * Records one immutable negative seller-score event when a storefront order
 * has no seller delivery notice by the server-confirmed 72-hour deadline.
 * The two-hour buyer response workflow remains separate.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_seller_delivery_breaches (
    event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    order_id uuid NOT NULL REFERENCES public.orders(order_id) ON DELETE RESTRICT,
    deadline_at timestamptz NOT NULL,
    detected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    score_delta smallint NOT NULL DEFAULT -1 CHECK (score_delta = -1),
    policy_version varchar(48) NOT NULL DEFAULT 'seller-delivery-v1'
      CHECK (policy_version = 'seller-delivery-v1'),
    UNIQUE (tenant_id, order_id)
  );

  CREATE INDEX rinovyx_seller_delivery_breaches_tenant_detected_idx
    ON public.rinovyx_seller_delivery_breaches (tenant_id, detected_at DESC);

  CREATE FUNCTION public.reject_rinovyx_seller_delivery_breach_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX seller delivery breach evidence is append-only';
  END;
  $function$;

  CREATE TRIGGER rinovyx_seller_delivery_breaches_append_only
    BEFORE UPDATE OR DELETE ON public.rinovyx_seller_delivery_breaches
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_seller_delivery_breach_mutation();

  ALTER TABLE public.rinovyx_seller_delivery_breaches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_seller_delivery_breaches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_seller_delivery_breaches_tenant_scope
    ON public.rinovyx_seller_delivery_breaches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON TABLE public.rinovyx_seller_delivery_breaches FROM PUBLIC;
  GRANT SELECT ON public.rinovyx_seller_delivery_breaches TO infinyx_app;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_seller_delivery_breach_mutation() FROM PUBLIC, infinyx_app;

  CREATE TABLE public.rinovyx_seller_delivery_policy_state (
    policy_id smallint PRIMARY KEY CHECK (policy_id = 1),
    policy_version varchar(48) NOT NULL CHECK (policy_version = 'seller-delivery-v1'),
    effective_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  INSERT INTO public.rinovyx_seller_delivery_policy_state (policy_id, policy_version)
  VALUES (1, 'seller-delivery-v1');

  REVOKE ALL ON TABLE public.rinovyx_seller_delivery_policy_state FROM PUBLIC;
  GRANT SELECT ON TABLE public.rinovyx_seller_delivery_policy_state TO infinyx_app;

  CREATE FUNCTION public.rinovyx_record_overdue_seller_deliveries(requested_limit integer DEFAULT 100)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    candidate record;
    now_at timestamptz := clock_timestamp();
    processed integer := 0;
    policy_effective_at timestamptz;
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid seller delivery breach batch size' USING ERRCODE = '22023';
    END IF;

    SELECT effective_at INTO policy_effective_at
      FROM public.rinovyx_seller_delivery_policy_state
     WHERE policy_id = 1 AND policy_version = 'seller-delivery-v1';
    IF NOT FOUND THEN RETURN 0; END IF;

    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id,
             deposit.verified_at + interval '72 hours' AS deadline_at
        FROM public.orders orders
        JOIN LATERAL (
          SELECT event.occurred_at AS verified_at
            FROM public.rinovyx_deposit_ledger_events event
           WHERE event.tenant_id = orders.tenant_id
             AND event.order_id = orders.order_id
             AND event.event_type = 'deposit_verified'
           ORDER BY event.occurred_at, event.event_id
           LIMIT 1
        ) deposit ON true
       WHERE orders.order_origin = 'storefront'
         AND orders.status IN ('draft', 'confirmed', 'fulfilled')
         AND orders.cancelled_at IS NULL
         AND deposit.verified_at >= policy_effective_at
         AND deposit.verified_at + interval '72 hours' <= now_at
         AND NOT EXISTS (
           SELECT 1 FROM public.rinovyx_deposit_ledger_events rejected
            WHERE rejected.tenant_id = orders.tenant_id
              AND rejected.order_id = orders.order_id
              AND rejected.event_type = 'seller_rejected'
         )
         AND NOT EXISTS (
           SELECT 1
             FROM public.rinovyx_delivery_confirmation_events delivered
            WHERE delivered.tenant_id = orders.tenant_id
              AND delivered.order_id = orders.order_id
              AND delivered.event_type = 'seller_notice'
              AND delivered.occurred_at <= deposit.verified_at + interval '72 hours'
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.rinovyx_seller_delivery_breaches breach
            WHERE breach.tenant_id = orders.tenant_id
              AND breach.order_id = orders.order_id
         )
       ORDER BY deposit.verified_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      INSERT INTO public.rinovyx_seller_delivery_breaches (
        tenant_id, order_id, deadline_at, detected_at, score_delta, policy_version
      ) VALUES (
        candidate.tenant_id, candidate.order_id, candidate.deadline_at,
        now_at, -1, 'seller-delivery-v1'
      ) ON CONFLICT (tenant_id, order_id) DO NOTHING;
      IF FOUND THEN
        processed := processed + 1;
      END IF;
    END LOOP;

    RETURN processed;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_record_overdue_seller_deliveries(integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_record_overdue_seller_deliveries(integer) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 143 is forward-only: seller delivery breach evidence and score history are immutable.');
};
