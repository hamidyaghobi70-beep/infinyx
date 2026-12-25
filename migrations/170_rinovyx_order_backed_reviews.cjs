exports.shorthands = undefined;

/**
 * Order-backed RINOVYX reviews.
 * Eligibility is derived only from the explicit buyer_confirmed delivery state.
 * auto_confirmed, seller notice, open cases and pending refunds never qualify.
 * Review evidence and seller responses are append-only; moderation is a separate
 * append-only event stream with a permission-checked platform function.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regclass('public.rinovyx_order_reviews') IS NOT NULL
       OR to_regclass('public.rinovyx_order_review_events') IS NOT NULL
       OR to_regclass('public.rinovyx_order_review_seller_responses') IS NOT NULL
       OR to_regclass('public.rinovyx_order_review_reports') IS NOT NULL
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rinovyx_review_executor') THEN
      RAISE EXCEPTION 'RINOVYX review objects already exist; refusing unknown privileges';
    END IF;
    IF to_regclass('public.orders') IS NULL
       OR to_regclass('public.rinovyx_delivery_confirmation_workflows') IS NULL
       OR to_regclass('public.rinovyx_public_order_receipt_confirmations') IS NULL
       OR to_regclass('public.rinovyx_public_order_cases') IS NULL
       OR to_regclass('public.rinovyx_deposit_ledger_events') IS NULL
       OR to_regclass('public.platform_staff_accounts') IS NULL
       OR to_regclass('public.platform_staff_role_assignments') IS NULL
       OR to_regclass('public.platform_role_permissions') IS NULL
       OR to_regclass('public.user_account_security') IS NULL
       OR to_regclass('public.security_audit_events') IS NULL
       OR to_regclass('public.users') IS NULL
       OR to_regclass('public.tenants') IS NULL
       OR to_regclass('public.tenant_memberships') IS NULL THEN
      RAISE EXCEPTION 'RINOVYX review prerequisite schema is missing';
    END IF;
  END;
  $preflight$;

  CREATE ROLE infinyx_rinovyx_review_executor
    NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
  GRANT USAGE, CREATE ON SCHEMA public TO infinyx_rinovyx_review_executor;

  INSERT INTO public.platform_roles(role_key, description)
  VALUES ('platform_review_moderator', 'Moderate public RINOVYX order reviews');
  INSERT INTO public.platform_role_permissions(role_key, permission_key)
  VALUES ('platform_review_moderator', 'platform.customer.review.moderate');

  CREATE TABLE public.rinovyx_order_reviews (
    review_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    product_quality smallint NOT NULL CHECK (product_quality BETWEEN 1 AND 5),
    description_accuracy smallint NOT NULL CHECK (description_accuracy BETWEEN 1 AND 5),
    seller_communication smallint NOT NULL CHECK (seller_communication BETWEEN 1 AND 5),
    delivery_experience smallint NOT NULL CHECK (delivery_experience BETWEEN 1 AND 5),
    review_text varchar(2000),
    submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_order_reviews_order_fk
      FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_order_reviews_one_per_order UNIQUE (tenant_id, order_id),
    CONSTRAINT rinovyx_order_reviews_identity_unique UNIQUE (tenant_id, review_id),
    CONSTRAINT rinovyx_order_reviews_text_check CHECK (
      review_text IS NULL OR (
        char_length(btrim(review_text)) BETWEEN 1 AND 2000
        AND review_text !~ '[[:cntrl:]]'
      )
    )
  );

  CREATE TABLE public.rinovyx_order_review_events (
    event_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    review_id uuid NOT NULL,
    actor_kind varchar(16) NOT NULL CHECK (actor_kind IN ('buyer','seller','platform')),
    actor_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
    event_code varchar(32) NOT NULL CHECK (event_code IN (
      'review_submitted','seller_response_submitted','review_reported',
      'review_hidden','review_restored'
    )),
    idempotency_key varchar(128) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
    details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, review_id)
      REFERENCES public.rinovyx_order_reviews(tenant_id, review_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, idempotency_key),
    CHECK ((actor_kind = 'buyer' AND actor_user_id IS NULL)
        OR (actor_kind IN ('seller','platform') AND actor_user_id IS NOT NULL))
  );

  CREATE TABLE public.rinovyx_order_review_seller_responses (
    response_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    review_id uuid NOT NULL,
    seller_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    response_text varchar(1200) NOT NULL
      CHECK (char_length(btrim(response_text)) BETWEEN 1 AND 1200
        AND response_text !~ '[[:cntrl:]]'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, review_id)
      REFERENCES public.rinovyx_order_reviews(tenant_id, review_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, review_id),
    UNIQUE (tenant_id, response_id)
  );

  CREATE TABLE public.rinovyx_order_review_reports (
    report_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    review_id uuid NOT NULL,
    reason_code varchar(32) NOT NULL CHECK (reason_code IN (
      'personal_information','harassment','spam','conflict_of_interest','other'
    )),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (tenant_id, review_id)
      REFERENCES public.rinovyx_order_reviews(tenant_id, review_id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, report_id)
  );

  CREATE INDEX rinovyx_order_reviews_tenant_submitted_idx
    ON public.rinovyx_order_reviews(tenant_id, submitted_at DESC, review_id DESC);
  CREATE INDEX rinovyx_order_review_events_review_idx
    ON public.rinovyx_order_review_events(tenant_id, review_id, occurred_at DESC, event_id DESC);
  CREATE INDEX rinovyx_order_review_reports_review_idx
    ON public.rinovyx_order_review_reports(tenant_id, review_id, created_at DESC);

  ALTER TABLE public.rinovyx_order_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_order_reviews FORCE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_order_review_events ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_order_review_events FORCE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_order_review_seller_responses ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_order_review_seller_responses FORCE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_order_review_reports ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_order_review_reports FORCE ROW LEVEL SECURITY;

  CREATE POLICY rinovyx_order_reviews_tenant_scope ON public.rinovyx_order_reviews
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  CREATE POLICY rinovyx_order_review_events_tenant_scope ON public.rinovyx_order_review_events
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  CREATE POLICY rinovyx_order_review_seller_responses_tenant_scope ON public.rinovyx_order_review_seller_responses
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  CREATE POLICY rinovyx_order_review_reports_tenant_scope ON public.rinovyx_order_review_reports
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_order_reviews, public.rinovyx_order_review_events,
    public.rinovyx_order_review_seller_responses, public.rinovyx_order_review_reports
    FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_order_reviews,
    public.rinovyx_order_review_events,
    public.rinovyx_order_review_seller_responses,
    public.rinovyx_order_review_reports TO infinyx_rinovyx_review_executor;
  GRANT SELECT ON public.orders, public.rinovyx_delivery_confirmation_workflows,
    public.rinovyx_public_order_receipt_confirmations, public.rinovyx_public_order_cases,
    public.rinovyx_deposit_ledger_events, public.tenant_memberships,
    public.tenants, public.platform_staff_accounts, public.platform_staff_role_assignments,
    public.platform_role_permissions, public.user_account_security
    TO infinyx_rinovyx_review_executor;
  GRANT INSERT ON public.security_audit_events TO infinyx_rinovyx_review_executor;
  -- SELECT FOR UPDATE requires UPDATE privilege; these non-login executor grants
  -- are used only to serialize eligibility and moderation, never to mutate evidence.
  GRANT UPDATE (confirmed_at) ON public.rinovyx_public_order_receipt_confirmations
    TO infinyx_rinovyx_review_executor;
  GRANT UPDATE (buyer_received_at) ON public.orders TO infinyx_rinovyx_review_executor;
  GRANT UPDATE (state) ON public.rinovyx_delivery_confirmation_workflows
    TO infinyx_rinovyx_review_executor;
  GRANT UPDATE (review_text) ON public.rinovyx_order_reviews
    TO infinyx_rinovyx_review_executor;

  CREATE FUNCTION public.reject_rinovyx_order_review_mutation()
  RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX review evidence is append-only' USING ERRCODE = '23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_order_reviews_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_order_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_order_review_mutation();
  CREATE TRIGGER rinovyx_order_review_events_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_order_review_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_order_review_mutation();
  CREATE TRIGGER rinovyx_order_review_seller_responses_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_order_review_seller_responses
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_order_review_mutation();
  CREATE TRIGGER rinovyx_order_review_reports_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_order_review_reports
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_order_review_mutation();

  CREATE FUNCTION public.rinovyx_submit_order_review(
    requested_token_hash bytea,
    requested_product_quality integer,
    requested_description_accuracy integer,
    requested_seller_communication integer,
    requested_delivery_experience integer,
    requested_review_text text,
    requested_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE token_row record; workflow_row record; prior_event record; order_row record;
          review_identifier uuid := gen_random_uuid(); now_at timestamptz := clock_timestamp();
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
       OR requested_product_quality IS NULL OR requested_product_quality NOT BETWEEN 1 AND 5
       OR requested_description_accuracy IS NULL OR requested_description_accuracy NOT BETWEEN 1 AND 5
       OR requested_seller_communication IS NULL OR requested_seller_communication NOT BETWEEN 1 AND 5
       OR requested_delivery_experience IS NULL OR requested_delivery_experience NOT BETWEEN 1 AND 5
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
       OR (requested_review_text IS NOT NULL AND (
         char_length(btrim(requested_review_text)) > 2000
         OR requested_review_text ~ '[[:cntrl:]]'
       )) THEN
      RAISE EXCEPTION 'Invalid RINOVYX order review request' USING ERRCODE = '22023';
    END IF;

    -- Resolve the order without locking the token, then follow the established
    -- order -> receipt-token -> delivery-workflow lock order used by migration 118.
    SELECT tenant_id, order_id, expires_at, confirmed_at
      INTO token_row
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash;
    IF NOT FOUND OR token_row.expires_at IS NULL OR token_row.expires_at <= now_at
       OR token_row.confirmed_at IS NULL THEN
      RETURN jsonb_build_object('status','review_not_eligible');
    END IF;

    SELECT order_origin, status, buyer_received_at INTO order_row
      FROM public.orders
     WHERE tenant_id = token_row.tenant_id AND order_id = token_row.order_id
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin IS DISTINCT FROM 'storefront'
       OR order_row.status IS NULL OR order_row.status NOT IN ('confirmed','fulfilled')
       OR order_row.buyer_received_at IS NULL THEN
      RETURN jsonb_build_object('status','review_not_eligible');
    END IF;

    SELECT tenant_id, order_id, expires_at, confirmed_at
      INTO token_row
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash
       AND tenant_id = token_row.tenant_id AND order_id = token_row.order_id
     FOR UPDATE;
    now_at := clock_timestamp();
    IF NOT FOUND OR token_row.expires_at IS NULL OR token_row.expires_at <= now_at
       OR token_row.confirmed_at IS NULL THEN
      RETURN jsonb_build_object('status','review_not_eligible');
    END IF;

    SELECT state INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = token_row.tenant_id AND order_id = token_row.order_id
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state IS DISTINCT FROM 'buyer_confirmed' THEN
      RETURN jsonb_build_object('status','review_not_eligible');
    END IF;

    SELECT event_code, review_id INTO prior_event
      FROM public.rinovyx_order_review_events
     WHERE tenant_id = token_row.tenant_id AND idempotency_key = requested_idempotency_key;
    IF FOUND THEN
      IF prior_event.event_code <> 'review_submitted'
         OR NOT EXISTS (
           SELECT 1 FROM public.rinovyx_order_reviews
            WHERE tenant_id = token_row.tenant_id AND review_id = prior_event.review_id
              AND order_id = token_row.order_id
              AND product_quality = requested_product_quality
              AND description_accuracy = requested_description_accuracy
              AND seller_communication = requested_seller_communication
              AND delivery_experience = requested_delivery_experience
              AND review_text IS NOT DISTINCT FROM NULLIF(btrim(requested_review_text), '')
         ) THEN
        RAISE EXCEPTION 'Review idempotency key reused for different content' USING ERRCODE = '23505';
      END IF;
      RETURN jsonb_build_object('status','submitted','reviewId',prior_event.review_id,'replayed',true);
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases
       WHERE tenant_id = token_row.tenant_id AND order_id = token_row.order_id
         AND state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events initiated
       WHERE initiated.tenant_id = token_row.tenant_id
         AND initiated.order_id = token_row.order_id
         AND initiated.event_type = 'refund_initiated'
         AND NOT EXISTS (
           SELECT 1 FROM public.rinovyx_deposit_ledger_events completed
            WHERE completed.tenant_id = initiated.tenant_id
              AND completed.order_id = initiated.order_id
              AND completed.event_type = 'refund_completed'
              AND completed.refund_reference = initiated.refund_reference
         )
    ) THEN
      RETURN jsonb_build_object('status','review_not_eligible');
    END IF;

    INSERT INTO public.rinovyx_order_reviews(
      review_id, tenant_id, order_id, product_quality, description_accuracy,
      seller_communication, delivery_experience, review_text, submitted_at
    ) VALUES (
      review_identifier, token_row.tenant_id, token_row.order_id,
      requested_product_quality, requested_description_accuracy,
      requested_seller_communication, requested_delivery_experience,
      NULLIF(btrim(requested_review_text), ''), now_at
    ) ON CONFLICT (tenant_id, order_id) DO NOTHING;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','already_reviewed');
    END IF;

    INSERT INTO public.rinovyx_order_review_events(
      event_id, tenant_id, review_id, actor_kind, event_code,
      idempotency_key, details, occurred_at
    ) VALUES (
      gen_random_uuid(), token_row.tenant_id, review_identifier, 'buyer',
      'review_submitted', requested_idempotency_key,
      jsonb_build_object('eligibility','explicit_buyer_confirmed'), now_at
    );

    RETURN jsonb_build_object('status','submitted','reviewId',review_identifier,'replayed',false);
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_list_public_store_reviews(
    requested_slug text, requested_limit integer
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE store_key text; visible_count bigint; result jsonb; aggregate_result jsonb;
  BEGIN
    IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
       OR requested_limit IS NULL OR requested_limit < 1 OR requested_limit > 50 THEN
      RAISE EXCEPTION 'Invalid public review query' USING ERRCODE = '22023';
    END IF;
    SELECT id INTO store_key FROM public.tenants
     WHERE storefront_slug = requested_slug AND storefront_status = 'published';
    IF NOT FOUND THEN RETURN NULL; END IF;

    WITH visible AS (
      SELECT review.* FROM public.rinovyx_order_reviews review
      WHERE review.tenant_id = store_key
        AND COALESCE((
          SELECT latest.event_code FROM public.rinovyx_order_review_events latest
           WHERE latest.tenant_id = review.tenant_id AND latest.review_id = review.review_id
             AND latest.event_code IN ('review_hidden','review_restored')
           ORDER BY latest.occurred_at DESC, latest.event_id DESC LIMIT 1
        ), 'review_submitted') <> 'review_hidden'
    )
    SELECT count(*) INTO visible_count FROM visible;

    SELECT CASE WHEN count(*) >= 5 THEN jsonb_build_object(
      'reviewCount', count(*),
      'averageProductQuality', round(avg(product_quality)::numeric, 2),
      'averageDescriptionAccuracy', round(avg(description_accuracy)::numeric, 2),
      'averageSellerCommunication', round(avg(seller_communication)::numeric, 2),
      'averageDeliveryExperience', round(avg(delivery_experience)::numeric, 2),
      'averageOverall', round(avg((product_quality + description_accuracy + seller_communication + delivery_experience)::numeric / 4), 2)
    ) ELSE jsonb_build_object('status','minimum_count_not_met','minimumCount',5) END
      INTO aggregate_result
      FROM public.rinovyx_order_reviews review
     WHERE review.tenant_id = store_key
       AND COALESCE((
         SELECT latest.event_code FROM public.rinovyx_order_review_events latest
          WHERE latest.tenant_id = review.tenant_id AND latest.review_id = review.review_id
            AND latest.event_code IN ('review_hidden','review_restored')
          ORDER BY latest.occurred_at DESC, latest.event_id DESC LIMIT 1
       ), 'review_submitted') <> 'review_hidden';

    SELECT COALESCE(jsonb_agg(entry ORDER BY submitted_at DESC, review_id DESC), '[]'::jsonb)
      INTO result
      FROM (
        SELECT jsonb_build_object(
          'reviewId', review.review_id,
          'reviewerLabel', 'خریدار تأییدشده',
          'submittedAt', review.submitted_at,
          'reviewText', review.review_text,
          'ratings', CASE WHEN visible_count >= 5 THEN jsonb_build_object(
            'productQuality', review.product_quality,
            'descriptionAccuracy', review.description_accuracy,
            'sellerCommunication', review.seller_communication,
            'deliveryExperience', review.delivery_experience
          ) ELSE NULL END,
          'sellerResponse', response.response_text
        ) AS entry, review.submitted_at, review.review_id
        FROM public.rinovyx_order_reviews review
        LEFT JOIN public.rinovyx_order_review_seller_responses response
          ON response.tenant_id = review.tenant_id AND response.review_id = review.review_id
        WHERE review.tenant_id = store_key
          AND COALESCE((
            SELECT latest.event_code FROM public.rinovyx_order_review_events latest
             WHERE latest.tenant_id = review.tenant_id AND latest.review_id = review.review_id
               AND latest.event_code IN ('review_hidden','review_restored')
             ORDER BY latest.occurred_at DESC, latest.event_id DESC LIMIT 1
          ), 'review_submitted') <> 'review_hidden'
        ORDER BY review.submitted_at DESC, review.review_id DESC
        LIMIT requested_limit
      ) selected;

    RETURN jsonb_build_object('aggregate', aggregate_result, 'reviews', result);
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_list_seller_order_reviews(
    requested_tenant_id text, requested_limit integer
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF requested_tenant_id IS NULL OR requested_tenant_id IS DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
       OR requested_limit IS NULL OR requested_limit < 1 OR requested_limit > 100
       OR NOT EXISTS (
         SELECT 1 FROM public.tenant_memberships membership
          WHERE membership.tenant_id = requested_tenant_id
            AND membership.internal_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
            AND membership.status = 'active'
            AND membership.role IN ('owner','admin','manager','editor')
       ) THEN
      RAISE EXCEPTION 'Seller review read denied or invalid' USING ERRCODE = '42501';
    END IF;
    SELECT COALESCE(jsonb_agg(item ORDER BY submitted_at DESC, review_id DESC), '[]'::jsonb)
      INTO result
      FROM (
        SELECT jsonb_build_object(
          'reviewId', review.review_id, 'orderId', review.order_id,
          'productQuality', review.product_quality,
          'descriptionAccuracy', review.description_accuracy,
          'sellerCommunication', review.seller_communication,
          'deliveryExperience', review.delivery_experience,
          'reviewText', review.review_text, 'submittedAt', review.submitted_at,
          'sellerResponse', response.response_text
        ) AS item, review.submitted_at, review.review_id
        FROM public.rinovyx_order_reviews review
        LEFT JOIN public.rinovyx_order_review_seller_responses response
          ON response.tenant_id = review.tenant_id AND response.review_id = review.review_id
        WHERE review.tenant_id = requested_tenant_id
        ORDER BY review.submitted_at DESC, review.review_id DESC
        LIMIT requested_limit
      ) selected;
    RETURN jsonb_build_object('reviews', result);
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_respond_to_order_review(
    requested_tenant_id text, requested_review_id uuid,
    requested_response_text text, requested_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE actor_key uuid := NULLIF(current_setting('app.user_id', true), '')::uuid;
          existing_response record; review_row record;
  BEGIN
    IF requested_tenant_id IS NULL OR requested_tenant_id IS DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
       OR requested_review_id IS NULL
       OR requested_response_text IS NULL
       OR char_length(btrim(requested_response_text)) NOT BETWEEN 1 AND 1200
       OR requested_response_text ~ '[[:cntrl:]]'
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.tenant_memberships membership
          WHERE membership.tenant_id = requested_tenant_id
            AND membership.internal_user_id = actor_key
            AND membership.status = 'active'
            AND membership.role IN ('owner','admin','manager','editor')
       ) THEN
      RAISE EXCEPTION 'Seller review response denied or invalid' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.rinovyx_order_reviews
     WHERE tenant_id = requested_tenant_id AND review_id = requested_review_id
     FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;

    SELECT response_id, response_text INTO existing_response
      FROM public.rinovyx_order_review_seller_responses
     WHERE tenant_id = requested_tenant_id AND review_id = requested_review_id;
    IF FOUND THEN
      IF existing_response.response_text = btrim(requested_response_text) THEN
        RETURN jsonb_build_object('status','already_responded','responseId',existing_response.response_id);
      END IF;
      RETURN jsonb_build_object('status','response_already_used');
    END IF;

    INSERT INTO public.rinovyx_order_review_seller_responses(
      response_id, tenant_id, review_id, seller_user_id, response_text
    ) VALUES (
      gen_random_uuid(), requested_tenant_id, requested_review_id, actor_key,
      btrim(requested_response_text)
    ) RETURNING response_id INTO existing_response;

    INSERT INTO public.rinovyx_order_review_events(
      event_id, tenant_id, review_id, actor_kind, actor_user_id,
      event_code, idempotency_key, details
    ) VALUES (
      gen_random_uuid(), requested_tenant_id, requested_review_id, 'seller', actor_key,
      'seller_response_submitted', requested_idempotency_key,
      jsonb_build_object('responseId', existing_response.response_id)
    );
    RETURN jsonb_build_object('status','responded','responseId',existing_response.response_id);
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_report_public_order_review(
    requested_token_hash bytea, requested_review_id uuid,
    requested_reason_code text, requested_idempotency_key text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE token_row record; existing_event record; report_identifier uuid := gen_random_uuid();
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
       OR requested_review_id IS NULL
       OR requested_reason_code IS NULL OR requested_reason_code NOT IN ('personal_information','harassment','spam','conflict_of_interest','other')
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$' THEN
      RAISE EXCEPTION 'Invalid review report request' USING ERRCODE = '22023';
    END IF;
    SELECT tenant_id, order_id INTO token_row
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash AND expires_at > clock_timestamp() AND confirmed_at IS NOT NULL;
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_order_reviews review
       WHERE review.tenant_id = token_row.tenant_id
         AND review.review_id = requested_review_id
         AND review.order_id <> token_row.order_id
    ) THEN
      RETURN jsonb_build_object('status','not_found');
    END IF;
    SELECT event_code, review_id INTO existing_event
      FROM public.rinovyx_order_review_events
     WHERE tenant_id = token_row.tenant_id AND idempotency_key = requested_idempotency_key;
    IF FOUND THEN
      IF existing_event.event_code <> 'review_reported' OR existing_event.review_id <> requested_review_id THEN
        RAISE EXCEPTION 'Review report idempotency key reused' USING ERRCODE = '23505';
      END IF;
      RETURN jsonb_build_object('status','reported','replayed',true);
    END IF;
    INSERT INTO public.rinovyx_order_review_reports(
      report_id, tenant_id, review_id, reason_code
    ) VALUES (report_identifier, token_row.tenant_id, requested_review_id, requested_reason_code);
    INSERT INTO public.rinovyx_order_review_events(
      event_id, tenant_id, review_id, actor_kind, event_code,
      idempotency_key, details
    ) VALUES (
      gen_random_uuid(), token_row.tenant_id, requested_review_id, 'buyer',
      'review_reported', requested_idempotency_key,
      jsonb_build_object('reportId', report_identifier, 'reasonCode', requested_reason_code)
    );
    RETURN jsonb_build_object('status','reported','replayed',false);
  END;
  $function$;

  CREATE FUNCTION public.platform_record_review_authorization_denial(
    requested_actor_user_id uuid, requested_reason_code text, requested_correlation_id uuid
  ) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  BEGIN
    IF requested_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM requested_actor_user_id
       OR requested_reason_code IS NULL
       OR requested_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected')
       OR requested_correlation_id IS NULL THEN
      RAISE EXCEPTION 'Invalid platform review authorization denial' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.security_audit_events(
      event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
      resource_type, resource_id, reason_code, occurred_at
    ) VALUES (
      gen_random_uuid(), 'authorization.denied', 'denied', requested_correlation_id,
      requested_actor_user_id, NULL, 'platform.authorization',
      'platform.customer.review.moderate', requested_reason_code, clock_timestamp()
    );
  END;
  $function$;

  CREATE FUNCTION public.platform_list_order_reviews(
    requested_actor_user_id uuid, requested_limit integer, requested_correlation_id uuid
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF requested_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM requested_actor_user_id
       OR requested_limit IS NULL OR requested_limit < 1 OR requested_limit > 100
       OR requested_correlation_id IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
        WHERE staff.user_id = requested_actor_user_id
          AND staff.status = 'active' AND account.status = 'active'
          AND permission.permission_key = 'platform.customer.review.moderate'
       ) THEN
      RAISE EXCEPTION 'Platform review queue read denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(item ORDER BY submitted_at DESC, review_id DESC), '[]'::jsonb)
      INTO result
      FROM (
        SELECT jsonb_build_object(
          'reviewId', review.review_id,
          'tenantId', review.tenant_id,
          'orderId', review.order_id,
          'ratings', jsonb_build_object(
            'productQuality', review.product_quality,
            'descriptionAccuracy', review.description_accuracy,
            'sellerCommunication', review.seller_communication,
            'deliveryExperience', review.delivery_experience
          ),
          'reviewText', review.review_text,
          'submittedAt', review.submitted_at,
          'moderationStatus', CASE moderation.event_code
            WHEN 'review_hidden' THEN 'hidden' ELSE 'visible' END,
          'reports', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'reasonCode', report.reason_code, 'createdAt', report.created_at
            ) ORDER BY report.created_at, report.report_id)
              FROM public.rinovyx_order_review_reports report
             WHERE report.tenant_id = review.tenant_id AND report.review_id = review.review_id
          ), '[]'::jsonb),
          'sellerResponse', seller_response.response_text
        ) AS item, review.submitted_at, review.review_id
        FROM public.rinovyx_order_reviews review
        LEFT JOIN LATERAL (
          SELECT event.event_code
            FROM public.rinovyx_order_review_events event
           WHERE event.tenant_id = review.tenant_id AND event.review_id = review.review_id
             AND event.event_code IN ('review_hidden','review_restored')
           ORDER BY event.occurred_at DESC, event.event_id DESC
           LIMIT 1
        ) moderation ON true
        LEFT JOIN public.rinovyx_order_review_seller_responses seller_response
          ON seller_response.tenant_id = review.tenant_id AND seller_response.review_id = review.review_id
        ORDER BY review.submitted_at DESC, review.review_id DESC
        LIMIT requested_limit
      ) selected;

    INSERT INTO public.security_audit_events(
      event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
      resource_type, resource_id, reason_code, occurred_at
    ) VALUES (
      gen_random_uuid(), 'privileged.action', 'succeeded', requested_correlation_id,
      requested_actor_user_id, NULL, 'rinovyx.order_review.moderation_queue', 'queue',
      NULL, clock_timestamp()
    );
    RETURN jsonb_build_object('reviews', result);
  END;
  $function$;

  CREATE FUNCTION public.platform_moderate_order_review(
    requested_actor_user_id uuid, requested_review_id uuid,
    requested_action text, requested_reason text, requested_correlation_id uuid
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public SET row_security = off
  AS $function$
  DECLARE review_row record; event_key text; existing_event record; expected_event_code text;
  BEGIN
    IF requested_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM requested_actor_user_id
       OR requested_review_id IS NULL
       OR requested_action IS NULL OR requested_action NOT IN ('hide','restore')
       OR requested_reason IS NULL OR char_length(btrim(requested_reason)) NOT BETWEEN 8 AND 500
       OR requested_reason ~ '[[:cntrl:]]'
       OR requested_correlation_id IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
        WHERE staff.user_id = requested_actor_user_id
          AND staff.status = 'active' AND account.status = 'active'
          AND permission.permission_key = 'platform.customer.review.moderate'
       ) THEN
      RAISE EXCEPTION 'Platform review moderation denied or invalid' USING ERRCODE = '42501';
    END IF;
    SELECT tenant_id INTO review_row FROM public.rinovyx_order_reviews
     WHERE review_id = requested_review_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;
    event_key := 'moderation:' || requested_correlation_id::text;
    expected_event_code := CASE requested_action
      WHEN 'hide' THEN 'review_hidden' ELSE 'review_restored' END;
    SELECT event_code, review_id INTO existing_event
      FROM public.rinovyx_order_review_events
     WHERE tenant_id = review_row.tenant_id AND idempotency_key = event_key;
    IF FOUND THEN
      IF existing_event.review_id <> requested_review_id
         OR existing_event.event_code <> expected_event_code THEN
        RAISE EXCEPTION 'Review moderation idempotency key reused' USING ERRCODE = '23505';
      END IF;
      RETURN jsonb_build_object(
        'status', CASE requested_action WHEN 'hide' THEN 'hidden' ELSE 'restored' END,
        'replayed', true
      );
    END IF;
    INSERT INTO public.rinovyx_order_review_events(
      event_id, tenant_id, review_id, actor_kind, actor_user_id,
      event_code, idempotency_key, details
    ) VALUES (
      gen_random_uuid(), review_row.tenant_id, requested_review_id, 'platform',
      requested_actor_user_id,
      expected_event_code,
      event_key, jsonb_build_object('reason', btrim(requested_reason))
    );
    INSERT INTO public.security_audit_events(
      event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
      resource_type, resource_id, reason_code, occurred_at
    ) VALUES (
      gen_random_uuid(), 'privileged.action', 'succeeded', requested_correlation_id,
      requested_actor_user_id, NULL, 'rinovyx.order_review', requested_review_id::text,
      NULL, clock_timestamp()
    );
    RETURN jsonb_build_object('status', CASE requested_action WHEN 'hide' THEN 'hidden' ELSE 'restored' END, 'replayed', false);
  END;
  $function$;

  GRANT infinyx_rinovyx_review_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  ALTER FUNCTION public.rinovyx_submit_order_review(bytea,integer,integer,integer,integer,text,text) OWNER TO infinyx_rinovyx_review_executor;
  ALTER FUNCTION public.rinovyx_list_public_store_reviews(text,integer) OWNER TO infinyx_rinovyx_review_executor;
  ALTER FUNCTION public.rinovyx_list_seller_order_reviews(text,integer) OWNER TO infinyx_rinovyx_review_executor;
  ALTER FUNCTION public.rinovyx_respond_to_order_review(text,uuid,text,text) OWNER TO infinyx_rinovyx_review_executor;
  ALTER FUNCTION public.rinovyx_report_public_order_review(bytea,uuid,text,text) OWNER TO infinyx_rinovyx_review_executor;
  ALTER FUNCTION public.platform_record_review_authorization_denial(uuid,text,uuid) OWNER TO infinyx_rinovyx_review_executor;
  ALTER FUNCTION public.platform_list_order_reviews(uuid,integer,uuid) OWNER TO infinyx_rinovyx_review_executor;
  ALTER FUNCTION public.platform_moderate_order_review(uuid,uuid,text,text,uuid) OWNER TO infinyx_rinovyx_review_executor;

  -- CREATE is needed only while ownership is transferred; the definer role
  -- must not retain schema object-creation capability at runtime.

  REVOKE ALL ON FUNCTION public.reject_rinovyx_order_review_mutation() FROM PUBLIC;
  SET LOCAL ROLE infinyx_rinovyx_review_executor;
  REVOKE ALL ON FUNCTION public.rinovyx_submit_order_review(bytea,integer,integer,integer,integer,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_list_public_store_reviews(text,integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_list_seller_order_reviews(text,integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_respond_to_order_review(text,uuid,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_report_public_order_review(bytea,uuid,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_record_review_authorization_denial(uuid,text,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_list_order_reviews(uuid,integer,uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_moderate_order_review(uuid,uuid,text,text,uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_submit_order_review(bytea,integer,integer,integer,integer,text,text),
    public.rinovyx_list_public_store_reviews(text,integer),
    public.rinovyx_report_public_order_review(bytea,uuid,text,text),
    public.rinovyx_list_seller_order_reviews(text,integer),
    public.rinovyx_respond_to_order_review(text,uuid,text,text),
    public.platform_record_review_authorization_denial(uuid,text,uuid),
    public.platform_list_order_reviews(uuid,integer,uuid),
    public.platform_moderate_order_review(uuid,uuid,text,text,uuid) TO infinyx_app;

  COMMENT ON TABLE public.rinovyx_order_reviews IS
    'One immutable buyer review per storefront order; eligibility requires explicit buyer_confirmed delivery, never auto_confirmed.';
  COMMENT ON TABLE public.rinovyx_order_review_events IS
    'Append-only buyer, seller and platform review evidence, including moderation history.';
  RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_review_executor;
  REVOKE SET OPTION FOR infinyx_rinovyx_review_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 170 is forward-only to preserve order review and moderation evidence.');
};
