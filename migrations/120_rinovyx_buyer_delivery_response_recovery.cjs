exports.shorthands = undefined;

/**
 * Recover buyer delivery terminal outcomes after a lost response, even when
 * the browser no longer has the original page-local idempotency key.
 * No new ledger event or buyer action is created during this recovery path.
 */
exports.up = pgm => pgm.sql(`
  CREATE OR REPLACE FUNCTION public.rinovyx_submit_buyer_delivery_response(
    requested_token_hash bytea,
    requested_action text,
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
    workflow_row record;
    order_row record;
    now_at timestamptz := clock_timestamp();
    next_state text;
    case_result jsonb;
    prior_event record;
    response_window_elapsed boolean := false;
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
       OR requested_action IS NULL
       OR requested_action NOT IN ('confirm_receipt','object_delivery')
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,96}$' THEN
      RAISE EXCEPTION 'Invalid buyer delivery response' USING ERRCODE = '22023';
    END IF;

    SELECT tenant_id, order_id, expires_at, confirmed_at
      INTO token_row
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash;
    IF NOT FOUND OR token_row.expires_at <= now_at THEN
      RETURN jsonb_build_object('status','credential_unavailable');
    END IF;

    SELECT status, fulfillment_status, order_origin
      INTO order_row
      FROM public.orders
     WHERE tenant_id = token_row.tenant_id AND order_id = token_row.order_id
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront' THEN
      RETURN jsonb_build_object('status','credential_unavailable');
    END IF;

    SELECT tenant_id, order_id, expires_at, confirmed_at
      INTO token_row
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash
     FOR UPDATE;
    now_at := clock_timestamp();
    IF NOT FOUND OR token_row.expires_at <= now_at THEN
      RETURN jsonb_build_object('status','credential_unavailable');
    END IF;

    SELECT CASE event_type
             WHEN 'buyer_objection' THEN 'objection_open'
             ELSE event_type
           END AS status,
           order_id INTO prior_event
      FROM public.rinovyx_delivery_confirmation_events
     WHERE tenant_id = token_row.tenant_id
       AND idempotency_key = requested_idempotency_key;
    IF FOUND THEN
      IF prior_event.order_id <> token_row.order_id
         OR (requested_action = 'confirm_receipt' AND prior_event.status NOT IN ('buyer_confirmed','auto_confirmed'))
         OR (requested_action = 'object_delivery' AND prior_event.status NOT IN ('objection_open','late_objection')) THEN
        RAISE EXCEPTION 'Buyer response idempotency key was reused' USING ERRCODE = '23505';
      END IF;
      RETURN jsonb_build_object('status',prior_event.status,'replayed',true);
    END IF;

    SELECT * INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = token_row.tenant_id AND order_id = token_row.order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','delivery_notice_not_recorded');
    END IF;

    -- Recover a committed terminal outcome even if the buyer lost the
    -- page-local idempotency key after the HTTP response was lost.
    -- The bearer token is still required and is never returned or persisted here.
    IF workflow_row.state = 'buyer_confirmed' AND requested_action = 'confirm_receipt' THEN
      IF token_row.confirmed_at IS NULL THEN
        RAISE EXCEPTION 'Buyer-confirmed workflow is missing its credential confirmation stamp'
          USING ERRCODE = '23514';
      END IF;
      RETURN jsonb_build_object('status','buyer_confirmed','replayed',true);
    ELSIF workflow_row.state = 'buyer_confirmed' THEN
      RETURN jsonb_build_object('status','response_not_available');
    ELSIF workflow_row.state = 'objection_open' AND requested_action = 'object_delivery' THEN
      RETURN jsonb_build_object('status','objection_open','replayed',true);
    ELSIF workflow_row.state = 'late_objection' AND requested_action = 'object_delivery' THEN
      RETURN jsonb_build_object('status','late_objection','replayed',true);
    ELSIF workflow_row.state = 'auto_confirmed' AND requested_action = 'confirm_receipt' THEN
      RETURN jsonb_build_object('status','auto_confirmed','replayed',true);
    END IF;

    -- A confirmed credential cannot start a new action. Its matching replay
    -- or the terminal-state recovery above are the only successful paths.
    IF token_row.confirmed_at IS NOT NULL THEN
      RETURN jsonb_build_object('status','credential_unavailable');
    END IF;

    -- The public buyer endpoint has no authenticated tenant transaction.
    -- Bind ledger trigger validation to the tenant proven by the bearer token.
    PERFORM set_config('app.tenant_id', token_row.tenant_id, true);

    IF workflow_row.state = 'awaiting_buyer' AND now_at >= workflow_row.deadline_at THEN
      response_window_elapsed := true;
      IF requested_action = 'object_delivery' THEN
        next_state := 'late_objection';
      ELSE
        next_state := 'auto_confirmed';
      END IF;
    ELSIF workflow_row.state = 'awaiting_buyer' AND requested_action = 'confirm_receipt' THEN
      next_state := 'buyer_confirmed';
    ELSIF workflow_row.state = 'awaiting_buyer' AND requested_action = 'object_delivery' THEN
      next_state := 'objection_open';
    ELSIF workflow_row.state = 'auto_confirmed' AND requested_action = 'object_delivery' THEN
      next_state := 'late_objection';
    ELSE
      RETURN jsonb_build_object('status','response_not_available');
    END IF;

    IF response_window_elapsed AND next_state = 'late_objection' THEN
      INSERT INTO public.rinovyx_delivery_confirmation_events (
        event_id, tenant_id, order_id, event_type, actor_type,
        idempotency_key, details, occurred_at
      ) VALUES (
        gen_random_uuid(), token_row.tenant_id, token_row.order_id,
        'auto_confirmed','system',
        'auto-confirm:' || token_row.order_id::text,
        jsonb_build_object('reason','buyer_response_window_elapsed_before_late_objection'),now_at
      ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
    END IF;

    IF next_state IN ('objection_open','late_objection') THEN
      SELECT public.rinovyx_submit_buyer_order_case(
        requested_token_hash, 'complaint', 'delivery_issue'
      ) INTO case_result;
      IF case_result IS NULL OR case_result ? 'error' THEN
        RAISE EXCEPTION 'Buyer delivery objection could not create a case' USING ERRCODE = '23514';
      END IF;
    ELSIF next_state = 'buyer_confirmed' THEN
      UPDATE public.orders
         SET buyer_received_at = now_at, updated_at = now_at
       WHERE tenant_id = token_row.tenant_id AND order_id = token_row.order_id
         AND buyer_received_at IS NULL;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('status','already_confirmed');
      END IF;
      UPDATE public.rinovyx_public_order_receipt_confirmations
         SET confirmed_at = now_at
       WHERE token_hash = requested_token_hash
         AND tenant_id = token_row.tenant_id
         AND order_id = token_row.order_id
         AND confirmed_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Buyer delivery credential confirmation could not be recorded'
          USING ERRCODE = '23514';
      END IF;

      INSERT INTO public.rinovyx_deposit_ledger_events (
        event_id, tenant_id, order_id, event_type, idempotency_key,
        actor_type, occurred_at
      ) VALUES (
        gen_random_uuid(), token_row.tenant_id, token_row.order_id,
        'buyer_receipt_confirmed','buyer-receipt:' || requested_idempotency_key,
        'buyer',now_at
      );
    END IF;

    UPDATE public.rinovyx_delivery_confirmation_workflows
       SET state = next_state,
           buyer_responded_at = CASE WHEN next_state IN ('buyer_confirmed','objection_open','late_objection') THEN now_at ELSE buyer_responded_at END,
           updated_at = now_at
     WHERE tenant_id = token_row.tenant_id AND order_id = token_row.order_id;

    INSERT INTO public.rinovyx_delivery_confirmation_events (
      event_id, tenant_id, order_id, event_type, actor_type,
      idempotency_key, details, occurred_at
    ) VALUES (
      gen_random_uuid(), token_row.tenant_id, token_row.order_id,
      CASE next_state
        WHEN 'buyer_confirmed' THEN 'buyer_confirmed'
        WHEN 'objection_open' THEN 'buyer_objection'
        WHEN 'late_objection' THEN 'late_objection'
        ELSE 'auto_confirmed'
      END,
      CASE WHEN next_state = 'auto_confirmed' THEN 'system' ELSE 'buyer' END,
      requested_idempotency_key,
      jsonb_build_object('previousState',workflow_row.state,'action',requested_action),
      now_at
    );

    RETURN jsonb_build_object('status',next_state,'replayed',false);
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea, text, text) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 120 is forward-only to preserve buyer confirmation and idempotency evidence.');
};
