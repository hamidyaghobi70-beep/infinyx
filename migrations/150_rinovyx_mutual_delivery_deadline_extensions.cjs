exports.shorthands = undefined;

/**
 * Adds a seller-proposed, buyer-accepted extension to the verified-deposit
 * 72-hour delivery deadline. No extension changes the deadline until both
 * parties have accepted; the seller's request is the seller's recorded assent.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_delivery_deadline_extension_requests (
    request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    requested_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    base_deadline_at timestamptz NOT NULL,
    proposed_deadline_at timestamptz NOT NULL,
    extension_hours smallint NOT NULL CHECK (extension_hours BETWEEN 1 AND 72),
    expires_at timestamptz NOT NULL,
    reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 12 AND 500),
    idempotency_key varchar(96) NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,96}$'),
    status varchar(16) NOT NULL CHECK (status IN ('pending','accepted','expired')),
    requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    buyer_accepted_at timestamptz,
    accepted_by_token_hash bytea,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CHECK (proposed_deadline_at > base_deadline_at),
    CHECK (proposed_deadline_at = base_deadline_at + (extension_hours * interval '1 hour')),
    CHECK (expires_at = base_deadline_at),
    CHECK (
      (status IN ('pending','expired') AND buyer_accepted_at IS NULL AND accepted_by_token_hash IS NULL)
      OR (status = 'accepted' AND buyer_accepted_at IS NOT NULL AND accepted_by_token_hash IS NOT NULL AND octet_length(accepted_by_token_hash) = 32)
    ),
    UNIQUE (tenant_id, idempotency_key)
  );

  CREATE UNIQUE INDEX rinovyx_delivery_deadline_one_pending_extension_idx
    ON public.rinovyx_delivery_deadline_extension_requests (tenant_id, order_id)
    WHERE status = 'pending';

  CREATE INDEX rinovyx_delivery_deadline_accepted_order_idx
    ON public.rinovyx_delivery_deadline_extension_requests
      (tenant_id, order_id, buyer_accepted_at DESC)
    WHERE status = 'accepted';

  CREATE INDEX rinovyx_delivery_deadline_latest_order_idx
    ON public.rinovyx_delivery_deadline_extension_requests
      (tenant_id, order_id, requested_at DESC, request_id DESC);

  CREATE TABLE public.rinovyx_delivery_deadline_extension_events (
    event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL REFERENCES public.rinovyx_delivery_deadline_extension_requests(request_id) ON DELETE RESTRICT,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(24) NOT NULL CHECK (event_type IN ('seller_requested','buyer_accepted','request_expired')),
    actor_type varchar(16) NOT NULL CHECK (actor_type IN ('seller','buyer','system')),
    actor_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
    idempotency_key varchar(96) NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key),
    CHECK ((actor_type = 'seller') = (actor_user_id IS NOT NULL)),
    CHECK (actor_type <> 'buyer' OR actor_user_id IS NULL)
  );

  CREATE INDEX rinovyx_delivery_deadline_extension_events_order_idx
    ON public.rinovyx_delivery_deadline_extension_events (tenant_id, order_id, occurred_at, event_id);

  ALTER TABLE public.rinovyx_delivery_deadline_extension_requests ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_delivery_deadline_extension_requests FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_delivery_deadline_extension_requests_tenant_scope
    ON public.rinovyx_delivery_deadline_extension_requests
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_delivery_deadline_extension_events ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_delivery_deadline_extension_events FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_delivery_deadline_extension_events_tenant_scope
    ON public.rinovyx_delivery_deadline_extension_events
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_delivery_deadline_extension_requests FROM PUBLIC, infinyx_app;
  REVOKE ALL ON public.rinovyx_delivery_deadline_extension_events FROM PUBLIC, infinyx_app;
  GRANT SELECT ON public.rinovyx_delivery_deadline_extension_requests,
                  public.rinovyx_delivery_deadline_extension_events TO infinyx_app;

  CREATE FUNCTION public.reject_rinovyx_delivery_deadline_extension_event_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX deadline extension events are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_delivery_deadline_extension_event_mutation() FROM PUBLIC;
  CREATE TRIGGER rinovyx_delivery_deadline_extension_events_no_update_delete
    BEFORE UPDATE OR DELETE ON public.rinovyx_delivery_deadline_extension_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_delivery_deadline_extension_event_mutation();

  CREATE FUNCTION public.rinovyx_request_seller_delivery_deadline_extension(
    requested_order_id uuid,
    requested_extension_hours integer,
    requested_reason text,
    requested_idempotency_key text
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    tenant_key text := NULLIF(current_setting('app.tenant_id', true), '');
    actor_key uuid := NULLIF(current_setting('app.user_id', true), '')::uuid;
    order_row record;
    verified_at timestamptz;
    current_deadline timestamptz;
    proposed_deadline timestamptz;
    existing_request record;
    now_at timestamptz := clock_timestamp();
    request_identifier uuid;
  BEGIN
    IF tenant_key IS NULL OR actor_key IS NULL OR requested_order_id IS NULL
       OR requested_extension_hours IS NULL OR requested_extension_hours NOT BETWEEN 1 AND 72
       OR requested_reason IS NULL OR length(btrim(requested_reason)) NOT BETWEEN 12 AND 500
       OR requested_reason <> btrim(requested_reason)
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,96}$' THEN
      RAISE EXCEPTION 'Invalid seller delivery deadline extension request' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.tenant_memberships membership
       WHERE membership.tenant_id = tenant_key
         AND membership.internal_user_id = actor_key
         AND membership.status = 'active'
         AND membership.role IN ('owner','admin','manager','editor')
    ) THEN
      RETURN jsonb_build_object('status','unauthorized');
    END IF;

    SELECT request_id, order_id, status, base_deadline_at, proposed_deadline_at, extension_hours, expires_at, reason
      INTO existing_request
      FROM public.rinovyx_delivery_deadline_extension_requests
     WHERE tenant_id = tenant_key AND idempotency_key = requested_idempotency_key;
    IF FOUND THEN
      IF existing_request.order_id <> requested_order_id
         OR existing_request.reason <> btrim(requested_reason)
         OR existing_request.extension_hours <> requested_extension_hours THEN
        RAISE EXCEPTION 'Deadline extension idempotency key was reused' USING ERRCODE = '23505';
      END IF;
      IF existing_request.status = 'expired' THEN
        RETURN jsonb_build_object('status','expired','replayed',true);
      END IF;
      RETURN jsonb_build_object(
        'status', existing_request.status,
        'requestId', existing_request.request_id,
        'proposedDeadlineAt', existing_request.proposed_deadline_at,
        'expiresAt', existing_request.expires_at,
        'replayed', true
      );
    END IF;

    SELECT status, fulfillment_status, order_origin, cancelled_at
      INTO order_row
      FROM public.orders
     WHERE tenant_id = tenant_key AND order_id = requested_order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','not_found');
    END IF;
    IF order_row.order_origin <> 'storefront' OR order_row.status <> 'confirmed'
       OR order_row.cancelled_at IS NOT NULL
       OR order_row.fulfillment_status IN ('dispatched','completed') THEN
      RETURN jsonb_build_object('status','not_extendable');
    END IF;

    SELECT occurred_at INTO verified_at
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = tenant_key AND order_id = requested_order_id
       AND event_type = 'deposit_verified'
     ORDER BY occurred_at, event_id
     LIMIT 1;
    IF verified_at IS NULL THEN
      RETURN jsonb_build_object('status','deposit_not_verified');
    END IF;

    SELECT COALESCE((
      SELECT extension.proposed_deadline_at
        FROM public.rinovyx_delivery_deadline_extension_requests extension
       WHERE extension.tenant_id = tenant_key AND extension.order_id = requested_order_id
         AND extension.status = 'accepted'
       ORDER BY extension.buyer_accepted_at DESC, extension.request_id DESC
       LIMIT 1
    ), verified_at + interval '72 hours')
    INTO current_deadline;

    now_at := clock_timestamp();
    IF now_at >= current_deadline THEN
      RETURN jsonb_build_object('status','deadline_elapsed');
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.rinovyx_delivery_confirmation_workflows workflow
       WHERE workflow.tenant_id = tenant_key AND workflow.order_id = requested_order_id
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_seller_delivery_breaches breach
       WHERE breach.tenant_id = tenant_key AND breach.order_id = requested_order_id
    ) THEN
      RETURN jsonb_build_object('status','not_extendable');
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_delivery_deadline_extension_requests extension
       WHERE extension.tenant_id = tenant_key AND extension.order_id = requested_order_id
         AND extension.status = 'pending'
    ) THEN
      RETURN jsonb_build_object('status','pending_request_exists');
    END IF;

    proposed_deadline := current_deadline + make_interval(hours => requested_extension_hours);
    request_identifier := gen_random_uuid();
    INSERT INTO public.rinovyx_delivery_deadline_extension_requests (
      request_id, tenant_id, order_id, requested_by_user_id,
      base_deadline_at, proposed_deadline_at, extension_hours, expires_at, reason,
      idempotency_key, status, requested_at
    ) VALUES (
      request_identifier, tenant_key, requested_order_id, actor_key,
      current_deadline, proposed_deadline, requested_extension_hours, current_deadline, btrim(requested_reason),
      requested_idempotency_key, 'pending', now_at
    );

    INSERT INTO public.rinovyx_delivery_deadline_extension_events (
      request_id, tenant_id, order_id, event_type, actor_type,
      actor_user_id, idempotency_key, details, occurred_at
    ) VALUES (
      request_identifier, tenant_key, requested_order_id, 'seller_requested', 'seller',
      actor_key, requested_idempotency_key,
      jsonb_build_object('baseDeadlineAt',current_deadline,
                         'proposedDeadlineAt',proposed_deadline,
                         'extensionHours',requested_extension_hours,
                         'reason',btrim(requested_reason)), now_at
    );

    RETURN jsonb_build_object(
      'status','pending','requestId',request_identifier,
      'baseDeadlineAt',current_deadline,
      'proposedDeadlineAt',proposed_deadline,
      'expiresAt',current_deadline,
      'sellerAcceptedAt',now_at,
      'replayed',false
    );
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_request_seller_delivery_deadline_extension(uuid, integer, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_request_seller_delivery_deadline_extension(uuid, integer, text, text) TO infinyx_app;

  CREATE FUNCTION public.rinovyx_accept_seller_delivery_deadline_extension(
    requested_token_hash bytea,
    requested_request_id uuid,
    requested_idempotency_key text
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    token_row record;
    request_row record;
    order_row record;
    now_at timestamptz := clock_timestamp();
    prior_event record;
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
       OR requested_request_id IS NULL
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,96}$' THEN
      RAISE EXCEPTION 'Invalid buyer deadline extension acceptance' USING ERRCODE = '22023';
    END IF;

    SELECT tenant_id, order_id, expires_at, confirmed_at
      INTO token_row
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash
     FOR UPDATE;
    IF NOT FOUND OR token_row.expires_at <= now_at OR token_row.confirmed_at IS NOT NULL THEN
      RETURN jsonb_build_object('status','credential_unavailable');
    END IF;

    SELECT status, fulfillment_status, cancelled_at
      INTO order_row
      FROM public.orders
     WHERE tenant_id = token_row.tenant_id AND order_id = token_row.order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','credential_unavailable');
    END IF;

    SELECT * INTO request_row
      FROM public.rinovyx_delivery_deadline_extension_requests
     WHERE request_id = requested_request_id
       AND tenant_id = token_row.tenant_id
       AND order_id = token_row.order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','request_not_found');
    END IF;

    SELECT request_id, event_type INTO prior_event
      FROM public.rinovyx_delivery_deadline_extension_events
     WHERE tenant_id = token_row.tenant_id
       AND idempotency_key = requested_idempotency_key;
    IF FOUND THEN
      IF prior_event.request_id <> requested_request_id OR prior_event.event_type <> 'buyer_accepted' THEN
        RAISE EXCEPTION 'Deadline extension idempotency key was reused' USING ERRCODE = '23505';
      END IF;
      RETURN jsonb_build_object('status','accepted','requestId',requested_request_id,'replayed',true);
    END IF;

    now_at := clock_timestamp();
    IF request_row.status = 'accepted' THEN
      RETURN jsonb_build_object(
        'status','accepted','requestId',requested_request_id,
        'proposedDeadlineAt',request_row.proposed_deadline_at,'replayed',true
      );
    END IF;
    IF request_row.status <> 'pending' THEN
      RETURN jsonb_build_object('status','request_not_pending');
    END IF;
    IF order_row.status <> 'confirmed' OR order_row.cancelled_at IS NOT NULL
       OR order_row.fulfillment_status IN ('dispatched','completed')
       OR EXISTS (
         SELECT 1 FROM public.rinovyx_delivery_confirmation_workflows workflow
          WHERE workflow.tenant_id = token_row.tenant_id AND workflow.order_id = token_row.order_id
       ) THEN
      UPDATE public.rinovyx_delivery_deadline_extension_requests
         SET status = 'expired'
       WHERE request_id = requested_request_id AND status = 'pending';
      INSERT INTO public.rinovyx_delivery_deadline_extension_events (
        request_id, tenant_id, order_id, event_type, actor_type,
        actor_user_id, idempotency_key, details, occurred_at
      ) VALUES (
        requested_request_id, token_row.tenant_id, token_row.order_id,
        'request_expired','system',NULL,
        'extension-expired:' || requested_request_id::text,
        jsonb_build_object('reason','delivery_or_order_state_changed'),now_at
      ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
      RETURN jsonb_build_object('status','expired');
    END IF;
    IF now_at >= request_row.expires_at THEN
      UPDATE public.rinovyx_delivery_deadline_extension_requests
         SET status = 'expired'
       WHERE request_id = requested_request_id AND status = 'pending';
      INSERT INTO public.rinovyx_delivery_deadline_extension_events (
        request_id, tenant_id, order_id, event_type, actor_type,
        actor_user_id, idempotency_key, details, occurred_at
      ) VALUES (
        requested_request_id, token_row.tenant_id, token_row.order_id,
        'request_expired','system',NULL,
        'extension-expired:' || requested_request_id::text,
        jsonb_build_object('reason','buyer_acceptance_deadline_elapsed'),now_at
      ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
      RETURN jsonb_build_object('status','expired');
    END IF;

    PERFORM set_config('app.tenant_id', token_row.tenant_id, true);
    UPDATE public.rinovyx_delivery_deadline_extension_requests
       SET status = 'accepted',
           buyer_accepted_at = now_at,
           accepted_by_token_hash = requested_token_hash
     WHERE request_id = requested_request_id AND status = 'pending';

    INSERT INTO public.rinovyx_delivery_deadline_extension_events (
      request_id, tenant_id, order_id, event_type, actor_type,
      actor_user_id, idempotency_key, details, occurred_at
    ) VALUES (
      requested_request_id, token_row.tenant_id, token_row.order_id,
      'buyer_accepted','buyer',NULL,requested_idempotency_key,
      jsonb_build_object('proposedDeadlineAt',request_row.proposed_deadline_at),now_at
    );

    RETURN jsonb_build_object(
      'status','accepted','requestId',requested_request_id,
      'proposedDeadlineAt',request_row.proposed_deadline_at,
      'buyerAcceptedAt',now_at,'replayed',false
    );
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_accept_seller_delivery_deadline_extension(bytea, uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_accept_seller_delivery_deadline_extension(bytea, uuid, text) TO infinyx_app;

  CREATE OR REPLACE FUNCTION public.rinovyx_record_overdue_seller_deliveries(requested_limit integer DEFAULT 100)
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

    UPDATE public.rinovyx_delivery_deadline_extension_requests extension
       SET status = 'expired'
     WHERE extension.status = 'pending'
       AND (
         extension.expires_at <= now_at
         OR EXISTS (
           SELECT 1 FROM public.orders orders
            WHERE orders.tenant_id = extension.tenant_id AND orders.order_id = extension.order_id
              AND (orders.status = 'cancelled' OR orders.cancelled_at IS NOT NULL
                   OR orders.fulfillment_status IN ('dispatched','completed'))
         )
         OR EXISTS (
           SELECT 1 FROM public.rinovyx_delivery_confirmation_workflows workflow
            WHERE workflow.tenant_id = extension.tenant_id AND workflow.order_id = extension.order_id
         )
       );

    INSERT INTO public.rinovyx_delivery_deadline_extension_events (
      request_id, tenant_id, order_id, event_type, actor_type,
      actor_user_id, idempotency_key, details, occurred_at
    )
    SELECT request_id, tenant_id, order_id, 'request_expired', 'system', NULL,
           'extension-expired:' || request_id::text,
           jsonb_build_object('reason', CASE
             WHEN rinovyx_delivery_deadline_extension_requests.expires_at <= now_at
               THEN 'buyer_acceptance_deadline_elapsed'
             ELSE 'delivery_or_order_state_changed'
           END), now_at
      FROM public.rinovyx_delivery_deadline_extension_requests
     WHERE status = 'expired'
       AND NOT EXISTS (
         SELECT 1 FROM public.rinovyx_delivery_deadline_extension_events event
          WHERE event.tenant_id = rinovyx_delivery_deadline_extension_requests.tenant_id
            AND event.idempotency_key = 'extension-expired:' || rinovyx_delivery_deadline_extension_requests.request_id::text
       )
    ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    SELECT effective_at INTO policy_effective_at
      FROM public.rinovyx_seller_delivery_policy_state
     WHERE policy_id = 1 AND policy_version = 'seller-delivery-v1';
    IF NOT FOUND THEN RETURN 0; END IF;

    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id,
             COALESCE(extension.proposed_deadline_at, deposit.verified_at + interval '72 hours') AS deadline_at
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
        LEFT JOIN LATERAL (
          SELECT request.proposed_deadline_at
            FROM public.rinovyx_delivery_deadline_extension_requests request
           WHERE request.tenant_id = orders.tenant_id
             AND request.order_id = orders.order_id
             AND request.status = 'accepted'
           ORDER BY request.buyer_accepted_at DESC, request.request_id DESC
           LIMIT 1
        ) extension ON true
       WHERE orders.order_origin = 'storefront'
         AND orders.status IN ('draft', 'confirmed')
         AND orders.cancelled_at IS NULL
         AND deposit.verified_at >= policy_effective_at
         AND COALESCE(extension.proposed_deadline_at, deposit.verified_at + interval '72 hours') <= now_at
         AND NOT EXISTS (
           SELECT 1 FROM public.rinovyx_deposit_ledger_events rejected
            WHERE rejected.tenant_id = orders.tenant_id
              AND rejected.order_id = orders.order_id
              AND rejected.event_type = 'seller_rejected'
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.rinovyx_delivery_confirmation_events delivered
            WHERE delivered.tenant_id = orders.tenant_id
              AND delivered.order_id = orders.order_id
              AND delivered.event_type = 'seller_notice'
              AND delivered.occurred_at <= COALESCE(extension.proposed_deadline_at, deposit.verified_at + interval '72 hours')
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.rinovyx_seller_delivery_breaches breach
            WHERE breach.tenant_id = orders.tenant_id
              AND breach.order_id = orders.order_id
         )
       ORDER BY COALESCE(extension.proposed_deadline_at, deposit.verified_at + interval '72 hours'),
                orders.tenant_id, orders.order_id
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

  CREATE OR REPLACE FUNCTION public.rinovyx_get_public_order_status(requested_token_hash bytea)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    result jsonb;
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32 THEN
      RETURN NULL;
    END IF;

    SELECT jsonb_build_object(
      'orderId', orders.order_id,
      'status', orders.status,
      'fulfillmentStatus', orders.fulfillment_status,
      'buyerReceivedAt', orders.buyer_received_at,
      'depositVerifiedAt', (
        SELECT event.occurred_at
          FROM public.rinovyx_deposit_ledger_events event
         WHERE event.tenant_id = orders.tenant_id
           AND event.order_id = orders.order_id
           AND event.event_type = 'deposit_verified'
         ORDER BY event.occurred_at, event.event_id
         LIMIT 1
      ),
      'sellerDeliveryDueAt', COALESCE((
        SELECT extension.proposed_deadline_at
          FROM public.rinovyx_delivery_deadline_extension_requests extension
         WHERE extension.tenant_id = orders.tenant_id
           AND extension.order_id = orders.order_id
           AND extension.status = 'accepted'
         ORDER BY extension.buyer_accepted_at DESC, extension.request_id DESC
         LIMIT 1
      ), (
        SELECT event.occurred_at + interval '72 hours'
          FROM public.rinovyx_deposit_ledger_events event
         WHERE event.tenant_id = orders.tenant_id
           AND event.order_id = orders.order_id
           AND event.event_type = 'deposit_verified'
         ORDER BY event.occurred_at, event.event_id
         LIMIT 1
      )),
      'deadlineExtension', (
        SELECT jsonb_build_object(
          'requestId', extension.request_id,
          'status', CASE
            WHEN extension.status = 'pending' AND (
              extension.expires_at <= clock_timestamp()
              OR orders.status = 'cancelled' OR orders.cancelled_at IS NOT NULL
              OR orders.fulfillment_status IN ('dispatched','completed')
              OR EXISTS (
                SELECT 1 FROM public.rinovyx_delivery_confirmation_workflows workflow
                 WHERE workflow.tenant_id = orders.tenant_id AND workflow.order_id = orders.order_id
              )
            ) THEN 'expired'
            ELSE extension.status
          END,
          'proposedDeadlineAt', extension.proposed_deadline_at,
          'expiresAt', extension.expires_at,
          'reason', extension.reason,
          'buyerAcceptedAt', extension.buyer_accepted_at
        )
          FROM public.rinovyx_delivery_deadline_extension_requests extension
         WHERE extension.tenant_id = orders.tenant_id
           AND extension.order_id = orders.order_id
         ORDER BY extension.requested_at DESC, extension.request_id DESC
         LIMIT 1
      ),
      'currencyCode', orders.currency_code,
      'currencyMinorUnitExponent', orders.currency_minor_unit_exponent,
      'totalMinorUnits', COALESCE(snapshot.payable_total_minor_units, orders.total_minor_units)::text,
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'productName', item.product_name_snapshot,
          'quantity', item.quantity,
          'lineTotalMinorUnits', item.line_total_minor_units::text,
          'currencyCode', item.currency_code
        ) ORDER BY item.created_at, item.order_item_id)
        FROM public.order_items item
        WHERE item.tenant_id = orders.tenant_id AND item.order_id = orders.order_id
      ), '[]'::jsonb)
    )
    INTO result
    FROM public.rinovyx_public_order_receipt_confirmations confirmation
    JOIN public.orders orders
      ON orders.tenant_id = confirmation.tenant_id
     AND orders.order_id = confirmation.order_id
    LEFT JOIN public.rinovyx_order_financial_snapshots snapshot
      ON snapshot.tenant_id = orders.tenant_id
     AND snapshot.order_id = orders.order_id
    WHERE confirmation.token_hash = requested_token_hash
      AND confirmation.expires_at > clock_timestamp();

    RETURN result;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_get_public_order_status(bytea) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_status(bytea) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 150 is forward-only: mutually accepted delivery deadline extensions and their audit history are immutable.');
};
