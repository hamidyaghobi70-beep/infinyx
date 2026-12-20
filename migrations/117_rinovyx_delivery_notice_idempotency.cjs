exports.shorthands = undefined;

/**
 * Correct same-key seller delivery-notice replay under concurrent requests.
 * The order row is the serialization point shared with buyer responses and
 * the deadline worker; replay is checked again after acquiring that lock.
 */
exports.up = pgm => pgm.sql(`
CREATE OR REPLACE FUNCTION public.rinovyx_record_delivery_notice(
    requested_order_id uuid,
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
    existing_event record;
    existing_workflow record;
    now_at timestamptz := clock_timestamp();
    deadline timestamptz;
  BEGIN
    IF tenant_key IS NULL OR actor_key IS NULL OR requested_order_id IS NULL
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,96}$' THEN
      RAISE EXCEPTION 'Invalid delivery notice request' USING ERRCODE = '22023';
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

    SELECT event_type, order_id INTO existing_event
      FROM public.rinovyx_delivery_confirmation_events
     WHERE tenant_id = tenant_key AND idempotency_key = requested_idempotency_key;
    IF FOUND THEN
      IF existing_event.order_id <> requested_order_id OR existing_event.event_type <> 'seller_notice' THEN
        RAISE EXCEPTION 'Delivery notice idempotency key was reused' USING ERRCODE = '23505';
      END IF;
      SELECT notice_at, deadline_at
        INTO existing_workflow
        FROM public.rinovyx_delivery_confirmation_workflows
       WHERE tenant_id = tenant_key AND order_id = requested_order_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Delivery notice event has no workflow' USING ERRCODE = '23514';
      END IF;
      RETURN jsonb_build_object(
        'status','notice_already_recorded','replayed',true,
        'noticeAt',existing_workflow.notice_at,
        'deadlineAt',existing_workflow.deadline_at
      );
    END IF;

    SELECT status, fulfillment_status, order_origin
      INTO order_row
      FROM public.orders
     WHERE tenant_id = tenant_key AND order_id = requested_order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','not_found');
    END IF;

    -- Recheck after the order lock: a concurrent same-key request may have
    -- committed while this transaction waited for the lock.
    SELECT event_type, order_id INTO existing_event
      FROM public.rinovyx_delivery_confirmation_events
     WHERE tenant_id = tenant_key AND idempotency_key = requested_idempotency_key;
    IF FOUND THEN
      IF existing_event.order_id <> requested_order_id OR existing_event.event_type <> 'seller_notice' THEN
        RAISE EXCEPTION 'Delivery notice idempotency key was reused' USING ERRCODE = '23505';
      END IF;
      SELECT notice_at, deadline_at
        INTO existing_workflow
        FROM public.rinovyx_delivery_confirmation_workflows
       WHERE tenant_id = tenant_key AND order_id = requested_order_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Delivery notice event has no workflow' USING ERRCODE = '23514';
      END IF;
      RETURN jsonb_build_object(
        'status','notice_already_recorded','replayed',true,
        'noticeAt',existing_workflow.notice_at,
        'deadlineAt',existing_workflow.deadline_at
      );
    END IF;
    -- A prior committed notice is a successful recovery outcome even if
    -- the original HTTP response was lost or the buyer credential later expired.
    SELECT state, notice_at, deadline_at
      INTO existing_workflow
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = tenant_key AND order_id = requested_order_id;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'status','notice_already_recorded','replayed',true,
        'noticeAt',existing_workflow.notice_at,
        'deadlineAt',existing_workflow.deadline_at
      );
    END IF;

    now_at := clock_timestamp();
    IF order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN jsonb_build_object('status','not_dispatched');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = tenant_key AND order_id = requested_order_id
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN jsonb_build_object('status','seller_acceptance_required');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_receipt_confirmations token
       WHERE token.tenant_id = tenant_key AND token.order_id = requested_order_id
         AND token.expires_at > now_at AND token.confirmed_at IS NULL
    ) THEN
      RETURN jsonb_build_object('status','buyer_credential_unavailable');
    END IF;

    deadline := now_at + interval '2 hours';
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, event_type, idempotency_key,
      actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), tenant_key, requested_order_id, 'delivered',
      'delivery-notice:' || requested_idempotency_key,
      'seller', actor_key, now_at
    );

    INSERT INTO public.rinovyx_delivery_confirmation_workflows (
      tenant_id, order_id, state, notice_at, deadline_at
    ) VALUES (tenant_key, requested_order_id, 'awaiting_buyer', now_at, deadline);

    INSERT INTO public.rinovyx_delivery_confirmation_events (
      event_id, tenant_id, order_id, event_type, actor_type,
      actor_user_id, idempotency_key, details, occurred_at
    ) VALUES (
      gen_random_uuid(), tenant_key, requested_order_id, 'seller_notice',
      'seller', actor_key, requested_idempotency_key,
      jsonb_build_object('deadlineAt', deadline), now_at
    );

    RETURN jsonb_build_object(
      'status','awaiting_buyer','replayed',false,
      'noticeAt',now_at,'deadlineAt',deadline
    );
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_record_delivery_notice(uuid, text) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 117 is forward-only to preserve delivery notice and idempotency history.');
};
