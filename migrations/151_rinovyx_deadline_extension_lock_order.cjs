exports.shorthands = undefined;

/**
 * Aligns buyer deadline-extension acceptance row locks with the existing
 * buyer delivery-response order: order first, then order-bound receipt token.
 * This prevents a token/order lock inversion under concurrent buyer actions.
 */
exports.up = pgm => pgm.sql(`
  CREATE OR REPLACE FUNCTION public.rinovyx_accept_seller_delivery_deadline_extension(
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
    token_identity record;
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

    -- Discover the order without locking the token. Buyer delivery responses
    -- lock the order before the token; all competing buyer actions must use
    -- that same order -> token lock order.
    SELECT tenant_id, order_id
      INTO token_identity
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','credential_unavailable');
    END IF;

    SELECT status, fulfillment_status, cancelled_at
      INTO order_row
      FROM public.orders
     WHERE tenant_id = token_identity.tenant_id
       AND order_id = token_identity.order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','credential_unavailable');
    END IF;

    -- Re-read and lock the credential only after the order lock is held.
    -- Revalidation closes expiry/confirmation races while waiting for the
    -- order row and ensures the token still resolves to the same order.
    SELECT tenant_id, order_id, expires_at, confirmed_at
      INTO token_row
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash
     FOR UPDATE;
    now_at := clock_timestamp();
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','credential_unavailable');
    END IF;
    IF token_row.tenant_id IS DISTINCT FROM token_identity.tenant_id
       OR token_row.order_id IS DISTINCT FROM token_identity.order_id
       OR token_row.expires_at <= now_at
       OR token_row.confirmed_at IS NOT NULL THEN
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
`);

exports.down = () => {
  throw new Error('Migration 151 is forward-only: it preserves consistent order-before-token locking for buyer consent.');
};
