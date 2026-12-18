exports.shorthands = undefined;

/** Least-privilege SECURITY DEFINER read paths for public reviews and staff moderation. */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_get_public_store_reviews(
      p_storefront_slug text, p_limit integer, p_offset integer
    ) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      store_tenant_id text;
      result jsonb;
    BEGIN
      IF p_storefront_slug IS NULL OR p_storefront_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
         OR p_limit NOT BETWEEN 1 AND 50 OR p_offset NOT BETWEEN 0 AND 5000 THEN
        RETURN NULL;
      END IF;
      SELECT tenant.id INTO store_tenant_id
        FROM public.tenants tenant
       WHERE tenant.storefront_slug = p_storefront_slug
         AND tenant.storefront_status = 'published';
      IF store_tenant_id IS NULL THEN RETURN NULL; END IF;

      WITH published AS (
        SELECT review.review_id, review.product_quality, review.listing_accuracy,
               review.delivery_punctuality, review.seller_communication,
               review.comment, review.published_at,
               seller_response.response_text,
               seller_response.created_at AS response_at
          FROM public.rinovyx_store_reviews review
          LEFT JOIN public.rinovyx_store_review_responses seller_response
            ON seller_response.tenant_id = review.tenant_id
           AND seller_response.review_id = review.review_id
         WHERE review.tenant_id = store_tenant_id
           AND review.moderation_state = 'published'
      ), aggregate AS (
        SELECT count(*)::integer AS review_count,
               round(avg((product_quality + listing_accuracy + delivery_punctuality + seller_communication)::numeric / 4), 2) AS overall,
               round(avg(product_quality), 2) AS product_quality,
               round(avg(listing_accuracy), 2) AS listing_accuracy,
               round(avg(delivery_punctuality), 2) AS delivery_punctuality,
               round(avg(seller_communication), 2) AS seller_communication
          FROM published
      ), page AS (
        SELECT * FROM published
         ORDER BY published_at DESC, review_id DESC
         LIMIT p_limit OFFSET p_offset
      )
      SELECT jsonb_build_object(
        'aggregate', (SELECT to_jsonb(aggregate) FROM aggregate),
        'reviews', COALESCE((
          SELECT jsonb_agg(to_jsonb(page) ORDER BY page.published_at DESC, page.review_id DESC)
            FROM page
        ), '[]'::jsonb)
      ) INTO result;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_list_store_review_moderation_queue(
      p_actor_user_id uuid
    ) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR public.platform_check_permission(p_actor_user_id, 'platform.rinovyx.reviews.moderate')
            IS DISTINCT FROM 'allowed' THEN
        RETURN '[]'::jsonb;
      END IF;
      RETURN COALESCE((
        SELECT jsonb_agg(to_jsonb(queue_row) ORDER BY queue_row.submitted_at, queue_row.review_id)
          FROM (
            SELECT review.review_id::text AS review_id, review.tenant_id,
                   review.order_id::text AS order_id, review.product_quality,
                   review.listing_accuracy, review.delivery_punctuality,
                   review.seller_communication, review.comment, review.submitted_at
              FROM public.rinovyx_store_reviews review
             WHERE review.moderation_state = 'pending'
             ORDER BY review.submitted_at ASC, review.review_id ASC
             LIMIT 100
          ) queue_row
      ), '[]'::jsonb);
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_public_store_reviews(text,integer,integer) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_store_reviews(text,integer,integer) TO PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_list_store_review_moderation_queue(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_list_store_review_moderation_queue(uuid) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 108 is forward-only to preserve review read and moderation boundaries.');
};
