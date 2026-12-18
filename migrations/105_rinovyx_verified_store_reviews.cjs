exports.shorthands = undefined;

/**
 * Verified-purchase reviews for RINOVYX V1.
 * Buyer identity is derived only from the one-time receipt confirmation token.
 * Reviews and reports are retained as auditable evidence; no buyer PII is copied.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_store_reviews (
      review_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      product_quality smallint NOT NULL CHECK (product_quality BETWEEN 1 AND 5),
      listing_accuracy smallint NOT NULL CHECK (listing_accuracy BETWEEN 1 AND 5),
      delivery_punctuality smallint NOT NULL CHECK (delivery_punctuality BETWEEN 1 AND 5),
      seller_communication smallint NOT NULL CHECK (seller_communication BETWEEN 1 AND 5),
      comment varchar(2000),
      moderation_state varchar(16) NOT NULL DEFAULT 'pending'
        CHECK (moderation_state IN ('pending','published','hidden','rejected')),
      submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      published_at timestamptz,
      UNIQUE (tenant_id, review_id),
      UNIQUE (tenant_id, order_id),
      FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CHECK ((moderation_state = 'published') = (published_at IS NOT NULL)),
      CHECK (comment IS NULL OR (length(btrim(comment)) BETWEEN 1 AND 2000))
    );

    CREATE INDEX rinovyx_store_reviews_public_idx
      ON public.rinovyx_store_reviews (tenant_id, published_at DESC, review_id DESC)
      WHERE moderation_state = 'published';
    CREATE INDEX rinovyx_store_reviews_moderation_idx
      ON public.rinovyx_store_reviews (moderation_state, submitted_at, review_id)
      WHERE moderation_state = 'pending';

    CREATE TABLE public.rinovyx_store_review_responses (
      response_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      review_id uuid NOT NULL,
      response_text varchar(1200) NOT NULL
        CHECK (length(btrim(response_text)) BETWEEN 1 AND 1200),
      actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (tenant_id, review_id),
      FOREIGN KEY (tenant_id, review_id)
        REFERENCES public.rinovyx_store_reviews(tenant_id, review_id) ON DELETE RESTRICT
    );

    CREATE TABLE public.rinovyx_store_review_reports (
      report_id uuid PRIMARY KEY,
      review_id uuid NOT NULL REFERENCES public.rinovyx_store_reviews(review_id) ON DELETE RESTRICT,
      reason_code varchar(32) NOT NULL CHECK (reason_code IN
        ('abuse','personal_information','irrelevant','suspected_fake','other')),
      submitted_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX rinovyx_store_review_reports_queue_idx
      ON public.rinovyx_store_review_reports (submitted_at, report_id);

    CREATE TABLE public.rinovyx_store_review_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      review_id uuid NOT NULL,
      event_code varchar(32) NOT NULL CHECK (event_code IN
        ('review_submitted','review_published','review_hidden','review_rejected','seller_responded')),
      actor_kind varchar(16) NOT NULL CHECK (actor_kind IN ('buyer','seller','moderator','system')),
      actor_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
      reason_code varchar(48),
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY (tenant_id, review_id)
        REFERENCES public.rinovyx_store_reviews(tenant_id, review_id) ON DELETE RESTRICT,
      CHECK ((actor_kind = 'seller' OR actor_kind = 'moderator') = (actor_user_id IS NOT NULL))
    );
    CREATE INDEX rinovyx_store_review_events_review_idx
      ON public.rinovyx_store_review_events (tenant_id, review_id, occurred_at, event_id);

    ALTER TABLE public.rinovyx_store_reviews ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_store_reviews FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_store_reviews_tenant_scope ON public.rinovyx_store_reviews
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_store_review_responses ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_store_review_responses FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_store_review_responses_tenant_scope ON public.rinovyx_store_review_responses
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_store_review_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_store_review_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_store_review_events_tenant_scope ON public.rinovyx_store_review_events
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_store_reviews, public.rinovyx_store_review_responses,
      public.rinovyx_store_review_reports, public.rinovyx_store_review_events FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_store_reviews, public.rinovyx_store_review_responses,
      public.rinovyx_store_review_reports, public.rinovyx_store_review_events FROM infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_store_reviews TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_store_review_responses TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_store_review_reports TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_store_review_events TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_store_reviews, public.rinovyx_store_review_responses,
         public.rinovyx_store_review_reports, public.rinovyx_store_review_events
      FROM infinyx_app;

    CREATE FUNCTION public.rinovyx_submit_store_review(
      p_token_hash bytea, p_quality integer, p_accuracy integer,
      p_punctuality integer, p_communication integer, p_comment text
    ) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      receipt record;
      new_review_id uuid := gen_random_uuid();
      submitted_at timestamptz := clock_timestamp();
    BEGIN
      IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32
         OR p_quality NOT BETWEEN 1 AND 5 OR p_accuracy NOT BETWEEN 1 AND 5
         OR p_punctuality NOT BETWEEN 1 AND 5 OR p_communication NOT BETWEEN 1 AND 5
         OR (p_comment IS NOT NULL AND (
           length(p_comment) NOT BETWEEN 1 AND 2000
           OR p_comment <> btrim(p_comment)
           OR p_comment ~ '[[:cntrl:]]'
           OR p_comment ~* '(https?://|www[.]|[[:alnum:]_-]+[.](com|ir|net|org|co|me|io|app|shop)(/|[[:space:]]|$))'
           OR p_comment ~ '([+]?[0-9][0-9 ().-]{7,}[0-9])'
         )) THEN
        RETURN NULL;
      END IF;

      SELECT c.tenant_id, c.order_id, c.expires_at, c.confirmed_at,
             o.status, o.order_origin, o.buyer_received_at, o.buyer_payment_reported_at
        INTO receipt
        FROM public.rinovyx_public_order_receipt_confirmations c
        JOIN public.orders o
          ON o.tenant_id = c.tenant_id AND o.order_id = c.order_id
       WHERE c.token_hash = p_token_hash
       FOR UPDATE OF c, o;
      IF NOT FOUND OR receipt.expires_at <= submitted_at
         OR receipt.confirmed_at IS NULL OR receipt.buyer_received_at IS NULL
         OR receipt.buyer_payment_reported_at IS NULL
         OR receipt.order_origin IS DISTINCT FROM 'storefront'
         OR receipt.status IS DISTINCT FROM 'fulfilled' THEN
        RETURN NULL;
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.rinovyx_public_order_cases cases
         WHERE cases.tenant_id = receipt.tenant_id
           AND cases.order_id = receipt.order_id
           AND cases.state IN ('open','responded')
      ) THEN
        RETURN jsonb_build_object('error','order_case_open');
      END IF;

      INSERT INTO public.rinovyx_store_reviews
        (review_id, tenant_id, order_id, product_quality, listing_accuracy,
         delivery_punctuality, seller_communication, comment, moderation_state, submitted_at)
      VALUES
        (new_review_id, receipt.tenant_id, receipt.order_id, p_quality, p_accuracy,
         p_punctuality, p_communication, p_comment, 'pending', submitted_at)
      ON CONFLICT (tenant_id, order_id) DO NOTHING;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('error','review_already_submitted');
      END IF;

      INSERT INTO public.rinovyx_store_review_events
        (event_id, tenant_id, review_id, event_code, actor_kind, occurred_at)
      VALUES (gen_random_uuid(), receipt.tenant_id, new_review_id,
              'review_submitted', 'buyer', submitted_at);
      RETURN jsonb_build_object('reviewId',new_review_id,'state','pending','submittedAt',submitted_at);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_report_store_review(
      p_review_id uuid, p_reason_code text
    ) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF p_review_id IS NULL OR p_reason_code NOT IN
        ('abuse','personal_information','irrelevant','suspected_fake','other') THEN
        RETURN false;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.rinovyx_store_reviews WHERE review_id = p_review_id
                     AND moderation_state = 'published') THEN
        RETURN false;
      END IF;
      INSERT INTO public.rinovyx_store_review_reports(report_id, review_id, reason_code)
      VALUES (gen_random_uuid(), p_review_id, p_reason_code);
      RETURN true;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_store_review(bytea,integer,integer,integer,integer,text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_store_review(bytea,integer,integer,integer,integer,text) TO PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_report_store_review(uuid,text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_report_store_review(uuid,text) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 105 is forward-only to preserve review and moderation evidence.');
};
