exports.shorthands = undefined;

/**
 * Persisted seller delivery notice, buyer confirmation/objection, and deadline
 * processing. Auto-confirmation is operational only: it never impersonates a
 * buyer or satisfies the buyer_receipt_confirmed ledger prerequisite.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_delivery_confirmation_workflows (
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    state varchar(24) NOT NULL CHECK (state IN (
      'awaiting_buyer','buyer_confirmed','objection_open',
      'auto_confirmed','late_objection'
    )),
    notice_at timestamptz NOT NULL,
    deadline_at timestamptz NOT NULL,
    buyer_responded_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id, order_id),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.rinovyx_public_order_receipt_confirmations(tenant_id, order_id)
      ON DELETE RESTRICT,
    CHECK (deadline_at = notice_at + interval '2 hours'),
    CHECK (
      (state IN ('awaiting_buyer','auto_confirmed') AND buyer_responded_at IS NULL)
      OR (state IN ('buyer_confirmed','objection_open','late_objection') AND buyer_responded_at IS NOT NULL)
    )
  );

  CREATE INDEX rinovyx_delivery_confirmation_deadline_idx
    ON public.rinovyx_delivery_confirmation_workflows (deadline_at, tenant_id, order_id)
    WHERE state = 'awaiting_buyer';

  CREATE TABLE public.rinovyx_delivery_confirmation_events (
    event_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    event_type varchar(32) NOT NULL CHECK (event_type IN (
      'seller_notice','buyer_confirmed','buyer_objection',
      'auto_confirmed','late_objection'
    )),
    actor_type varchar(16) NOT NULL CHECK (actor_type IN ('buyer','seller','system')),
    actor_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
    idempotency_key varchar(128) NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.rinovyx_delivery_confirmation_workflows(tenant_id, order_id)
      ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key),
    CHECK ((actor_type = 'seller') = (actor_user_id IS NOT NULL)),
    CHECK (actor_type <> 'buyer' OR actor_user_id IS NULL),
    CHECK (jsonb_typeof(details) = 'object')
  );

  CREATE INDEX rinovyx_delivery_confirmation_events_order_idx
    ON public.rinovyx_delivery_confirmation_events (tenant_id, order_id, occurred_at, event_id);

  ALTER TABLE public.rinovyx_delivery_confirmation_workflows ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_delivery_confirmation_workflows FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_delivery_confirmation_workflows_tenant_scope
    ON public.rinovyx_delivery_confirmation_workflows
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_delivery_confirmation_events ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_delivery_confirmation_events FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_delivery_confirmation_events_tenant_scope
    ON public.rinovyx_delivery_confirmation_events
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_delivery_confirmation_workflows FROM PUBLIC;
  REVOKE ALL ON public.rinovyx_delivery_confirmation_events FROM PUBLIC;
  GRANT SELECT ON public.rinovyx_delivery_confirmation_workflows,
                  public.rinovyx_delivery_confirmation_events TO infinyx_app;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_delivery_confirmation_workflows,
       public.rinovyx_delivery_confirmation_events FROM infinyx_app;

  -- All token mutations are performed by SECURITY DEFINER functions. The
  -- application role must not be able to replace or revoke buyer credentials.
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.rinovyx_public_order_receipt_confirmations FROM infinyx_app;
  GRANT SELECT ON public.rinovyx_public_order_receipt_confirmations TO infinyx_app;

  CREATE FUNCTION public.reject_rinovyx_delivery_confirmation_event_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX delivery confirmation events are append-only'
      USING ERRCODE = '23514';
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.reject_rinovyx_delivery_confirmation_event_mutation() FROM PUBLIC;
  CREATE TRIGGER rinovyx_delivery_confirmation_events_no_update_delete
    BEFORE UPDATE OR DELETE ON public.rinovyx_delivery_confirmation_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_delivery_confirmation_event_mutation();
  CREATE TRIGGER rinovyx_delivery_confirmation_events_no_truncate
    BEFORE TRUNCATE ON public.rinovyx_delivery_confirmation_events
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_rinovyx_delivery_confirmation_event_mutation();

  CREATE FUNCTION public.rinovyx_record_delivery_notice(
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
    now_at timestamptz := clock_timestamp();
    deadline timestamptz;
  BEGIN
    IF tenant_key IS NULL OR actor_key IS NULL OR requested_order_id IS NULL
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,96}
      FROM public.rinovyx_delivery_confirmation_events
     WHERE tenant_id = tenant_key AND idempotency_key = requested_idempotency_key;
    IF FOUND THEN
      IF existing_event.order_id <> requested_order_id OR existing_event.event_type <> 'seller_notice' THEN
        RAISE EXCEPTION 'Delivery notice idempotency key was reused' USING ERRCODE = '23505';
      END IF;
      RETURN jsonb_build_object('status','awaiting_buyer','replayed',true);
    END IF;

    SELECT status, fulfillment_status, order_origin
      INTO order_row
      FROM public.orders
     WHERE tenant_id = tenant_key AND order_id = requested_order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','not_found');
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

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_delivery_confirmation_workflows
       WHERE tenant_id = tenant_key AND order_id = requested_order_id
    ) THEN
      RETURN jsonb_build_object('status','notice_already_recorded','replayed',false);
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

  CREATE FUNCTION public.rinovyx_submit_buyer_delivery_response(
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
    IF NOT FOUND OR token_row.expires_at <= now_at OR token_row.confirmed_at IS NOT NULL THEN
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
    IF NOT FOUND OR token_row.expires_at <= now_at OR token_row.confirmed_at IS NOT NULL THEN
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
         OR (requested_action = 'object_delivery' AND prior_event.status NOT IN ('buyer_objection','late_objection')) THEN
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

  CREATE FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(requested_limit integer DEFAULT 100)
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
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid delivery deadline batch size' USING ERRCODE = '22023';
    END IF;

    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state = 'awaiting_buyer'
         AND workflow.deadline_at <= now_at
       ORDER BY workflow.deadline_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      UPDATE public.rinovyx_delivery_confirmation_workflows
         SET state = 'auto_confirmed', updated_at = now_at
       WHERE tenant_id = candidate.tenant_id AND order_id = candidate.order_id
         AND state = 'awaiting_buyer' AND deadline_at <= now_at;
      IF FOUND THEN
        INSERT INTO public.rinovyx_delivery_confirmation_events (
          event_id, tenant_id, order_id, event_type, actor_type,
          idempotency_key, details, occurred_at
        ) VALUES (
          gen_random_uuid(), candidate.tenant_id, candidate.order_id,
          'auto_confirmed','system',
          'auto-confirm:' || candidate.order_id::text,
          jsonb_build_object('reason','buyer_response_window_elapsed'),now_at
        ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) TO infinyx_app;

  CREATE FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    workflow_state text;
    target_order_origin text;
  BEGIN
    IF NEW.event_type <> 'platform_share_recognized' THEN
      RETURN NEW;
    END IF;

    SELECT order_origin INTO target_order_origin
      FROM public.orders
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
     FOR UPDATE;
    IF NOT FOUND OR target_order_origin <> 'storefront' THEN
      RETURN NEW;
    END IF;

    SELECT state INTO workflow_state
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
     FOR UPDATE;

    IF workflow_state IS DISTINCT FROM 'buyer_confirmed' THEN
      RAISE EXCEPTION 'Platform share is held until explicit buyer delivery confirmation; operational auto-confirmation is not buyer consent'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release() FROM PUBLIC;
  CREATE TRIGGER rinovyx_delivery_confirmation_financial_gate
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release();

  COMMENT ON TABLE public.rinovyx_delivery_confirmation_workflows IS
    'Persisted two-hour buyer response workflow. Auto-confirmation is operational only and never substitutes for explicit buyer confirmation.';
`);

exports.down = () => {
  throw new Error('Migration 116 is forward-only to preserve delivery notices, buyer objections, and financial control evidence.');
};
 THEN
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
      RETURN jsonb_build_object('status','awaiting_buyer','replayed',true);
    END IF;

    SELECT status, fulfillment_status, order_origin
      INTO order_row
      FROM public.orders
     WHERE tenant_id = tenant_key AND order_id = requested_order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','not_found');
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

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_delivery_confirmation_workflows
       WHERE tenant_id = tenant_key AND order_id = requested_order_id
    ) THEN
      RETURN jsonb_build_object('status','notice_already_recorded','replayed',false);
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

  CREATE FUNCTION public.rinovyx_submit_buyer_delivery_response(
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
    IF NOT FOUND OR token_row.expires_at <= now_at OR token_row.confirmed_at IS NOT NULL THEN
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
    IF NOT FOUND OR token_row.expires_at <= now_at OR token_row.confirmed_at IS NOT NULL THEN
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
         OR (requested_action = 'object_delivery' AND prior_event.status NOT IN ('buyer_objection','late_objection')) THEN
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

  CREATE FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(requested_limit integer DEFAULT 100)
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
  BEGIN
    IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid delivery deadline batch size' USING ERRCODE = '22023';
    END IF;

    FOR candidate IN
      SELECT orders.tenant_id, orders.order_id
        FROM public.orders
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = orders.tenant_id
         AND workflow.order_id = orders.order_id
       WHERE workflow.state = 'awaiting_buyer'
         AND workflow.deadline_at <= now_at
       ORDER BY workflow.deadline_at, orders.tenant_id, orders.order_id
       LIMIT requested_limit
       FOR UPDATE OF orders SKIP LOCKED
    LOOP
      UPDATE public.rinovyx_delivery_confirmation_workflows
         SET state = 'auto_confirmed', updated_at = now_at
       WHERE tenant_id = candidate.tenant_id AND order_id = candidate.order_id
         AND state = 'awaiting_buyer' AND deadline_at <= now_at;
      IF FOUND THEN
        INSERT INTO public.rinovyx_delivery_confirmation_events (
          event_id, tenant_id, order_id, event_type, actor_type,
          idempotency_key, details, occurred_at
        ) VALUES (
          gen_random_uuid(), candidate.tenant_id, candidate.order_id,
          'auto_confirmed','system',
          'auto-confirm:' || candidate.order_id::text,
          jsonb_build_object('reason','buyer_response_window_elapsed'),now_at
        ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
        processed := processed + 1;
      END IF;
    END LOOP;
    RETURN processed;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_auto_confirm_expired_delivery_windows(integer) TO infinyx_app;

  CREATE FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    workflow_state text;
    target_order_origin text;
  BEGIN
    IF NEW.event_type <> 'platform_share_recognized' THEN
      RETURN NEW;
    END IF;

    SELECT order_origin INTO target_order_origin
      FROM public.orders
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
     FOR UPDATE;
    IF NOT FOUND OR target_order_origin <> 'storefront' THEN
      RETURN NEW;
    END IF;

    SELECT state INTO workflow_state
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
     FOR UPDATE;

    IF workflow_state IS DISTINCT FROM 'buyer_confirmed' THEN
      RAISE EXCEPTION 'Platform share is held until explicit buyer delivery confirmation; operational auto-confirmation is not buyer consent'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release() FROM PUBLIC;
  CREATE TRIGGER rinovyx_delivery_confirmation_financial_gate
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release();

  COMMENT ON TABLE public.rinovyx_delivery_confirmation_workflows IS
    'Persisted two-hour buyer response workflow. Auto-confirmation is operational only and never substitutes for explicit buyer confirmation.';
`);

exports.down = () => {
  throw new Error('Migration 116 is forward-only to preserve delivery notices, buyer objections, and financial control evidence.');
};
