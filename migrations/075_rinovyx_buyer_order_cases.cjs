exports.shorthands = undefined;

/**
 * Buyer-authorized order case intake for cancellation, return and complaints.
 * The public side is bearer-token scoped and structured-code only: no free text,
 * contact details, addresses, direct chat, refund, or order-state mutation.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_public_order_cases (
      case_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      case_type varchar(16) NOT NULL CHECK (case_type IN ('cancellation','return','complaint')),
      reason_code varchar(32) NOT NULL CHECK (reason_code IN (
        'changed_mind','duplicate_order','wrong_item','damaged_item',
        'not_as_described','delivery_issue','product_quality','seller_promise','other'
      )),
      state varchar(16) NOT NULL DEFAULT 'open' CHECK (state IN ('open','responded','closed')),
      seller_response_code varchar(32) CHECK (seller_response_code IN (
        'received','reviewing','need_buyer_action','cannot_process','closed_no_order_change'
      )),
      buyer_response_code varchar(32) CHECK (buyer_response_code IN ('confirm_request','cannot_provide','withdraw_request')),
      submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      closed_at timestamptz,
      seller_actor_user_id uuid,
      UNIQUE (tenant_id, case_id),
      FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CHECK ((state = 'closed') = (closed_at IS NOT NULL)),
      CHECK ((seller_response_code IS NULL) = (seller_actor_user_id IS NULL)),
      CHECK (
        (state = 'open' AND seller_response_code IS NULL)
        OR (state = 'responded' AND seller_response_code IS NOT NULL)
        OR (state = 'closed' AND (
          (seller_response_code = 'closed_no_order_change' AND seller_actor_user_id IS NOT NULL)
          OR (buyer_response_code = 'withdraw_request' AND seller_response_code IS NULL AND seller_actor_user_id IS NULL)
        ))
      )
    );

    CREATE UNIQUE INDEX rinovyx_public_order_cases_one_active_type_idx
      ON public.rinovyx_public_order_cases (tenant_id, order_id, case_type)
      WHERE state IN ('open','responded');

    CREATE INDEX rinovyx_public_order_cases_tenant_order_idx
      ON public.rinovyx_public_order_cases (tenant_id, order_id, submitted_at DESC);

    CREATE TABLE public.rinovyx_public_order_case_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      case_id uuid NOT NULL,
      actor_kind varchar(16) NOT NULL CHECK (actor_kind IN ('buyer','seller')),
      actor_user_id uuid,
      event_code varchar(32) NOT NULL CHECK (event_code IN (
        'case_submitted','buyer_action_submitted','seller_received','seller_reviewing',
        'buyer_action_requested','seller_cannot_process','case_closed_no_order_change'
      )),
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CHECK ((actor_kind = 'seller') = (actor_user_id IS NOT NULL)),
      CHECK ((actor_kind = 'buyer' AND event_code IN ('case_submitted','buyer_action_submitted')) OR (actor_kind = 'seller' AND event_code NOT IN ('case_submitted','buyer_action_submitted'))),
      FOREIGN KEY (tenant_id, case_id)
        REFERENCES public.rinovyx_public_order_cases(tenant_id, case_id) ON DELETE RESTRICT
    );

    CREATE INDEX rinovyx_public_order_case_events_case_idx
      ON public.rinovyx_public_order_case_events (tenant_id, case_id, occurred_at, event_id);

    ALTER TABLE public.rinovyx_public_order_cases ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_public_order_cases FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_public_order_cases_tenant_scope
      ON public.rinovyx_public_order_cases
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_public_order_case_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_public_order_case_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_public_order_case_events_tenant_scope
      ON public.rinovyx_public_order_case_events
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_public_order_cases FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_public_order_case_events FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_public_order_cases FROM infinyx_app;
    REVOKE ALL ON public.rinovyx_public_order_case_events FROM infinyx_app;
    GRANT SELECT ON public.rinovyx_public_order_cases TO infinyx_app;
    GRANT UPDATE (state, seller_response_code, buyer_response_code, updated_at, closed_at, seller_actor_user_id)
      ON public.rinovyx_public_order_cases TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_public_order_case_events TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_public_order_case_events FROM infinyx_app;

    CREATE FUNCTION public.rinovyx_submit_buyer_order_case(
      requested_token_hash bytea,
      requested_case_type text,
      requested_reason_code text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      order_row record;
      new_case_id uuid := gen_random_uuid();
      new_case_state text := 'open';
      case_created_at timestamptz := clock_timestamp();
    BEGIN
      IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
         OR requested_case_type IS NULL OR requested_reason_code IS NULL
         OR requested_case_type NOT IN ('cancellation','return','complaint')
         OR requested_reason_code NOT IN (
           'changed_mind','duplicate_order','wrong_item','damaged_item',
           'not_as_described','delivery_issue','product_quality','seller_promise','other'
         ) THEN
        RETURN NULL;
      END IF;
      IF (requested_case_type = 'cancellation' AND requested_reason_code NOT IN ('changed_mind','duplicate_order','wrong_item','other'))
         OR (requested_case_type = 'return' AND requested_reason_code NOT IN ('wrong_item','damaged_item','not_as_described','other'))
         OR (requested_case_type = 'complaint' AND requested_reason_code NOT IN ('delivery_issue','product_quality','seller_promise','other')) THEN
        RETURN NULL;
      END IF;

      SELECT confirmation.tenant_id, confirmation.order_id, orders.status,
             orders.fulfillment_status
        INTO order_row
        FROM public.rinovyx_public_order_receipt_confirmations confirmation
        JOIN public.orders orders
          ON orders.tenant_id = confirmation.tenant_id
         AND orders.order_id = confirmation.order_id
       WHERE confirmation.token_hash = requested_token_hash
         AND confirmation.expires_at > clock_timestamp()
       FOR SHARE OF confirmation, orders;
      IF NOT FOUND THEN RETURN NULL; END IF;

      IF requested_case_type = 'cancellation'
         AND (order_row.status NOT IN ('draft','confirmed')
              OR order_row.fulfillment_status IN ('dispatched','completed')) THEN
        RETURN jsonb_build_object('error','cancellation_not_available');
      END IF;
      IF requested_case_type = 'return'
         AND order_row.fulfillment_status NOT IN ('dispatched','completed') THEN
        RETURN jsonb_build_object('error','return_not_available');
      END IF;
      IF requested_case_type = 'complaint'
         AND order_row.status NOT IN ('confirmed','fulfilled','cancelled') THEN
        RETURN jsonb_build_object('error','complaint_not_available');
      END IF;

      INSERT INTO public.rinovyx_public_order_cases
        (case_id, tenant_id, order_id, case_type, reason_code, submitted_at)
      VALUES
        (new_case_id, order_row.tenant_id, order_row.order_id,
         requested_case_type, requested_reason_code, case_created_at)
      ON CONFLICT (tenant_id, order_id, case_type)
        WHERE state IN ('open','responded') DO NOTHING;
      IF NOT FOUND THEN
        SELECT case_id, case_type, reason_code, state, submitted_at
          INTO order_row
          FROM public.rinovyx_public_order_cases
         WHERE tenant_id = order_row.tenant_id
           AND order_id = order_row.order_id
           AND case_type = requested_case_type
           AND state IN ('open','responded')
         LIMIT 1;
        RETURN jsonb_build_object(
          'caseId', order_row.case_id,
          'caseType', order_row.case_type,
          'reasonCode', order_row.reason_code,
          'state', order_row.state,
          'submittedAt', order_row.submitted_at,
          'alreadyOpen', true
        );
      END IF;

      INSERT INTO public.rinovyx_public_order_case_events
        (event_id, tenant_id, case_id, actor_kind, event_code)
      VALUES
        (gen_random_uuid(), order_row.tenant_id, new_case_id, 'buyer', 'case_submitted');

      RETURN jsonb_build_object(
        'caseId', new_case_id,
        'caseType', requested_case_type,
        'reasonCode', requested_reason_code,
        'state', new_case_state,
        'submittedAt', case_created_at
      );
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_get_buyer_order_cases(requested_token_hash bytea)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32 THEN
        RETURN NULL;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.rinovyx_public_order_receipt_confirmations confirmation
         WHERE confirmation.token_hash = requested_token_hash
           AND confirmation.expires_at > clock_timestamp()
      ) THEN
        RETURN NULL;
      END IF;
      SELECT jsonb_build_object(
        'cases', COALESCE(jsonb_agg(
          jsonb_build_object(
            'caseId', cases.case_id,
            'caseType', cases.case_type,
            'reasonCode', cases.reason_code,
            'state', cases.state,
            'sellerResponseCode', cases.seller_response_code,
            'buyerResponseCode', cases.buyer_response_code,
            'submittedAt', cases.submitted_at,
            'updatedAt', cases.updated_at,
            'closedAt', cases.closed_at,
            'history', COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                'actor', events.actor_kind,
                'event', events.event_code,
                'occurredAt', events.occurred_at
              ) ORDER BY events.occurred_at, events.event_id)
              FROM public.rinovyx_public_order_case_events events
              WHERE events.tenant_id = cases.tenant_id AND events.case_id = cases.case_id
            ), '[]'::jsonb)
          ) ORDER BY cases.submitted_at DESC
        ), '[]'::jsonb)
      )
      INTO result
      FROM public.rinovyx_public_order_receipt_confirmations confirmation
      JOIN public.rinovyx_public_order_cases cases
        ON cases.tenant_id = confirmation.tenant_id
       AND cases.order_id = confirmation.order_id
      WHERE confirmation.token_hash = requested_token_hash
        AND confirmation.expires_at > clock_timestamp();
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_buyer_respond_to_order_case(
      requested_token_hash bytea,
      requested_case_id uuid,
      requested_action_code text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      target_case record;
      next_state text;
    BEGIN
      IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
         OR requested_case_id IS NULL OR requested_action_code IS NULL
         OR requested_action_code NOT IN ('confirm_request','cannot_provide','withdraw_request') THEN
        RETURN NULL;
      END IF;
      SELECT cases.case_id, cases.tenant_id, cases.state, cases.seller_response_code
        INTO target_case
        FROM public.rinovyx_public_order_receipt_confirmations confirmation
        JOIN public.rinovyx_public_order_cases cases
          ON cases.tenant_id = confirmation.tenant_id
         AND cases.order_id = confirmation.order_id
       WHERE confirmation.token_hash = requested_token_hash
         AND confirmation.expires_at > clock_timestamp()
         AND cases.case_id = requested_case_id
       FOR UPDATE OF cases;
      IF NOT FOUND OR target_case.state <> 'responded'
         OR target_case.seller_response_code <> 'need_buyer_action' THEN
        RETURN NULL;
      END IF;
      next_state := CASE WHEN requested_action_code = 'withdraw_request' THEN 'closed' ELSE 'open' END;
      UPDATE public.rinovyx_public_order_cases
         SET state = next_state,
             buyer_response_code = requested_action_code,
             seller_response_code = NULL,
             seller_actor_user_id = NULL,
             updated_at = clock_timestamp(),
             closed_at = CASE WHEN next_state = 'closed' THEN clock_timestamp() ELSE NULL END
       WHERE tenant_id = target_case.tenant_id AND case_id = target_case.case_id;
      INSERT INTO public.rinovyx_public_order_case_events
        (event_id, tenant_id, case_id, actor_kind, event_code)
      VALUES
        (gen_random_uuid(), target_case.tenant_id, target_case.case_id, 'buyer', 'buyer_action_submitted');
      RETURN jsonb_build_object('caseId', target_case.case_id, 'state', next_state, 'buyerResponseCode', requested_action_code);
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_order_case(bytea,text,text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_order_cases(bytea) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_buyer_respond_to_order_case(bytea,uuid,text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_buyer_order_case(bytea,text,text) TO PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_order_cases(bytea) TO PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_buyer_respond_to_order_case(bytea,uuid,text) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 075 is forward-only to preserve buyer case and event history.');
};
