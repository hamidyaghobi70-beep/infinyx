exports.shorthands = undefined;

/**
 * Adds an explicitly assignable platform review-moderation permission.
 * No existing staff member is granted this role automatically.
 */
exports.up = pgm => {
  pgm.sql(`
    INSERT INTO public.platform_roles(role_key, description)
    VALUES ('platform_reviews_moderator', 'Moderate RINOVYX customer reviews')
    ON CONFLICT (role_key) DO NOTHING;

    INSERT INTO public.platform_role_permissions(role_key, permission_key)
    VALUES ('platform_reviews_moderator', 'platform.rinovyx.reviews.moderate')
    ON CONFLICT (role_key, permission_key) DO NOTHING;

    CREATE FUNCTION public.rinovyx_moderate_store_review(
      p_actor_user_id uuid, p_review_id uuid, p_action text, p_reason_code text
    ) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      review_row record;
      next_state text;
      event_code text;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_review_id IS NULL
         OR p_action NOT IN ('publish','hide','reject')
         OR p_reason_code NOT IN (
           'content_acceptable','personal_information','abuse','irrelevant','suspected_fake','other'
         ) THEN
        RETURN false;
      END IF;

      IF public.platform_check_permission(p_actor_user_id, 'platform.rinovyx.reviews.moderate')
         IS DISTINCT FROM 'allowed' THEN
        RETURN false;
      END IF;

      SELECT review_id, tenant_id, moderation_state
        INTO review_row
        FROM public.rinovyx_store_reviews
       WHERE review_id = p_review_id
       FOR UPDATE;
      IF NOT FOUND THEN RETURN false; END IF;

      IF p_action = 'publish' AND review_row.moderation_state IN ('pending','hidden') THEN
        next_state := 'published'; event_code := 'review_published';
      ELSIF p_action = 'hide' AND review_row.moderation_state = 'published' THEN
        next_state := 'hidden'; event_code := 'review_hidden';
      ELSIF p_action = 'reject' AND review_row.moderation_state IN ('pending','hidden') THEN
        next_state := 'rejected'; event_code := 'review_rejected';
      ELSE
        RETURN false;
      END IF;

      UPDATE public.rinovyx_store_reviews
         SET moderation_state = next_state,
             published_at = CASE WHEN next_state = 'published' THEN clock_timestamp() ELSE NULL END
       WHERE review_id = p_review_id;

      INSERT INTO public.rinovyx_store_review_events
        (event_id, tenant_id, review_id, event_code, actor_kind, actor_user_id, reason_code)
      VALUES
        (gen_random_uuid(), review_row.tenant_id, p_review_id, event_code,
         'moderator', p_actor_user_id, p_reason_code);
      RETURN true;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_moderate_store_review(uuid,uuid,text,text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_moderate_store_review(uuid,uuid,text,text) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 107 is forward-only to preserve review moderation authority and history.');
};
