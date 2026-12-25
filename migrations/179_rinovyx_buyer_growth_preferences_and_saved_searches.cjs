exports.up = pgm => pgm.sql(String.raw`

CREATE TABLE public.rinovyx_buyer_growth_preferences (
  buyer_user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  personalization_enabled boolean NOT NULL DEFAULT false,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.rinovyx_buyer_interest_categories (
  buyer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  category_code text NOT NULL CHECK (category_code IN (
    'apparel_bags_shoes','jewelry_accessories','home_kitchen_decor','handicrafts_art',
    'beauty_personal_care','food_grocery','toys_children','books_stationery'
  )),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (buyer_user_id,category_code)
);

CREATE TABLE public.rinovyx_buyer_saved_searches (
  search_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  search_query text NOT NULL CHECK (length(btrim(search_query)) BETWEEN 2 AND 120),
  normalized_query text NOT NULL CHECK (length(normalized_query) BETWEEN 2 AND 120),
  category_code text CHECK (category_code IS NULL OR category_code IN (
    'apparel_bags_shoes','jewelry_accessories','home_kitchen_decor','handicrafts_art',
    'beauty_personal_care','food_grocery','toys_children','books_stationery'
  )),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  CONSTRAINT rinovyx_buyer_saved_searches_query_no_controls
    CHECK (search_query !~ '[[:cntrl:]]' AND normalized_query !~ '[[:cntrl:]]')
);

CREATE UNIQUE INDEX rinovyx_buyer_saved_searches_identity_unique
  ON public.rinovyx_buyer_saved_searches
    (buyer_user_id,normalized_query,COALESCE(category_code,''));
CREATE INDEX rinovyx_buyer_saved_searches_recent_idx
  ON public.rinovyx_buyer_saved_searches(buyer_user_id,created_at DESC,search_id DESC);

ALTER TABLE public.rinovyx_buyer_growth_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_growth_preferences FORCE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_interest_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_interest_categories FORCE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_saved_searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_saved_searches FORCE ROW LEVEL SECURITY;

CREATE POLICY rinovyx_buyer_growth_preferences_owner
  ON public.rinovyx_buyer_growth_preferences
  USING (buyer_user_id = NULLIF(current_setting('app.user_id',true),'')::uuid)
  WITH CHECK (buyer_user_id = NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY rinovyx_buyer_interest_categories_owner
  ON public.rinovyx_buyer_interest_categories
  USING (buyer_user_id = NULLIF(current_setting('app.user_id',true),'')::uuid)
  WITH CHECK (buyer_user_id = NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY rinovyx_buyer_saved_searches_owner
  ON public.rinovyx_buyer_saved_searches
  USING (buyer_user_id = NULLIF(current_setting('app.user_id',true),'')::uuid)
  WITH CHECK (buyer_user_id = NULLIF(current_setting('app.user_id',true),'')::uuid);

REVOKE ALL ON public.rinovyx_buyer_growth_preferences,
  public.rinovyx_buyer_interest_categories,
  public.rinovyx_buyer_saved_searches FROM PUBLIC, infinyx_app;
GRANT SELECT ON public.rinovyx_buyer_growth_preferences,
  public.rinovyx_buyer_interest_categories,
  public.rinovyx_buyer_saved_searches TO infinyx_rinovyx_buyer_engagement_executor;
GRANT INSERT (buyer_user_id,personalization_enabled)
  ON public.rinovyx_buyer_growth_preferences TO infinyx_rinovyx_buyer_engagement_executor;
GRANT UPDATE (personalization_enabled,version,updated_at)
  ON public.rinovyx_buyer_growth_preferences TO infinyx_rinovyx_buyer_engagement_executor;
GRANT INSERT (buyer_user_id,category_code)
  ON public.rinovyx_buyer_interest_categories TO infinyx_rinovyx_buyer_engagement_executor;
GRANT DELETE ON public.rinovyx_buyer_interest_categories TO infinyx_rinovyx_buyer_engagement_executor;
GRANT INSERT (buyer_user_id,search_query,normalized_query,category_code)
  ON public.rinovyx_buyer_saved_searches TO infinyx_rinovyx_buyer_engagement_executor;
GRANT DELETE ON public.rinovyx_buyer_saved_searches TO infinyx_rinovyx_buyer_engagement_executor;

GRANT infinyx_rinovyx_buyer_engagement_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_buyer_engagement_executor;
SET LOCAL ROLE infinyx_rinovyx_buyer_engagement_executor;
CREATE FUNCTION public.rinovyx_get_buyer_growth_preferences()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid; enabled boolean; interests jsonb;
BEGIN
  actor := public.rinovyx_buyer_engagement_actor();
  SELECT personalization_enabled INTO enabled
    FROM public.rinovyx_buyer_growth_preferences WHERE buyer_user_id = actor;
  SELECT COALESCE(jsonb_agg(category_code ORDER BY category_code),'[]'::jsonb)
    INTO interests
    FROM public.rinovyx_buyer_interest_categories WHERE buyer_user_id = actor;
  RETURN jsonb_build_object(
    'personalizationEnabled',COALESCE(enabled,false),
    'interestCategories',COALESCE(interests,'[]'::jsonb)
  );
END;
$function$;
ALTER FUNCTION public.rinovyx_get_buyer_growth_preferences() OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_growth_preferences() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_growth_preferences() TO infinyx_app;

CREATE FUNCTION public.rinovyx_set_buyer_growth_preferences(
  requested_personalization_enabled boolean,
  requested_interest_categories text[]
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid; categories text[]; distinct_count integer;
BEGIN
  actor := public.rinovyx_buyer_engagement_actor();
  categories := COALESCE(requested_interest_categories,ARRAY[]::text[]);
  IF requested_personalization_enabled IS NULL OR cardinality(categories) > 8
     OR array_position(categories,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid buyer growth preferences' USING ERRCODE = '22023';
  END IF;
  SELECT count(DISTINCT u.category) INTO distinct_count FROM unnest(categories) AS u(category);
  IF distinct_count <> cardinality(categories) OR EXISTS (
    SELECT 1 FROM unnest(categories) AS u(category)
    WHERE u.category NOT IN (
      'apparel_bags_shoes','jewelry_accessories','home_kitchen_decor','handicrafts_art',
      'beauty_personal_care','food_grocery','toys_children','books_stationery'
    )
  ) THEN
    RAISE EXCEPTION 'Invalid buyer interest category' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.rinovyx_buyer_growth_preferences(buyer_user_id,personalization_enabled)
  VALUES (actor,requested_personalization_enabled)
  ON CONFLICT (buyer_user_id) DO UPDATE
    SET personalization_enabled = EXCLUDED.personalization_enabled,
        version = public.rinovyx_buyer_growth_preferences.version + 1,
        updated_at = now();
  DELETE FROM public.rinovyx_buyer_interest_categories WHERE buyer_user_id = actor;
  INSERT INTO public.rinovyx_buyer_interest_categories(buyer_user_id,category_code)
  SELECT actor,u.category FROM unnest(categories) AS u(category);
  RETURN public.rinovyx_get_buyer_growth_preferences();
END;
$function$;
ALTER FUNCTION public.rinovyx_set_buyer_growth_preferences(boolean,text[]) OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_set_buyer_growth_preferences(boolean,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_set_buyer_growth_preferences(boolean,text[]) TO infinyx_app;

CREATE FUNCTION public.rinovyx_list_buyer_saved_searches(requested_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid;
BEGIN
  actor := public.rinovyx_buyer_engagement_actor();
  IF requested_limit IS NULL OR requested_limit < 1 OR requested_limit > 50 THEN
    RAISE EXCEPTION 'Invalid saved search limit' USING ERRCODE = '22023';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'searchId',search.search_id,
      'query',search.search_query,
      'categoryCode',search.category_code,
      'createdAt',search.created_at,
      'lastUsedAt',search.last_used_at
    ) ORDER BY search.created_at DESC,search.search_id DESC)
    FROM (
      SELECT search_id,search_query,category_code,created_at,last_used_at
        FROM public.rinovyx_buyer_saved_searches
       WHERE buyer_user_id = actor
       ORDER BY created_at DESC,search_id DESC
       LIMIT requested_limit
    ) search
  ),'[]'::jsonb);
END;
$function$;
ALTER FUNCTION public.rinovyx_list_buyer_saved_searches(integer) OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_list_buyer_saved_searches(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_list_buyer_saved_searches(integer) TO infinyx_app;

CREATE FUNCTION public.rinovyx_save_buyer_search(requested_query text, requested_category_code text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid; normalized text; saved_id uuid; inserted_count integer; saved_count integer;
BEGIN
  actor := public.rinovyx_buyer_engagement_actor();
  IF requested_query IS NULL OR length(btrim(requested_query)) NOT BETWEEN 2 AND 120
     OR requested_query ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Invalid saved search query' USING ERRCODE = '22023';
  END IF;
  IF requested_category_code IS NOT NULL AND requested_category_code NOT IN (
    'apparel_bags_shoes','jewelry_accessories','home_kitchen_decor','handicrafts_art',
    'beauty_personal_care','food_grocery','toys_children','books_stationery'
  ) THEN
    RAISE EXCEPTION 'Invalid saved search category' USING ERRCODE = '22023';
  END IF;
  normalized := lower(regexp_replace(btrim(requested_query),'\s+',' ','g'));
  IF length(normalized) < 2 OR length(normalized) > 120 THEN
    RAISE EXCEPTION 'Invalid normalized saved search query' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.rinovyx_buyer_growth_preferences(buyer_user_id)
  VALUES (actor) ON CONFLICT (buyer_user_id) DO NOTHING;
  PERFORM preferences.buyer_user_id
    FROM public.rinovyx_buyer_growth_preferences preferences
   WHERE preferences.buyer_user_id = actor
   FOR UPDATE;
  SELECT search_id INTO saved_id
    FROM public.rinovyx_buyer_saved_searches
   WHERE buyer_user_id = actor AND normalized_query = normalized
     AND category_code IS NOT DISTINCT FROM requested_category_code;
  IF FOUND THEN
    RETURN jsonb_build_object('kind','already_saved','searchId',saved_id);
  END IF;
  SELECT count(*) INTO saved_count FROM public.rinovyx_buyer_saved_searches WHERE buyer_user_id = actor;
  IF saved_count >= 50 THEN
    RETURN jsonb_build_object('kind','limit_reached');
  END IF;
  INSERT INTO public.rinovyx_buyer_saved_searches(
    buyer_user_id,search_query,normalized_query,category_code
  ) VALUES (actor,btrim(requested_query),normalized,requested_category_code)
  ON CONFLICT DO NOTHING
  RETURNING search_id INTO saved_id;
  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  IF inserted_count = 0 THEN
    SELECT search_id INTO saved_id FROM public.rinovyx_buyer_saved_searches
     WHERE buyer_user_id = actor AND normalized_query = normalized
       AND category_code IS NOT DISTINCT FROM requested_category_code;
    RETURN jsonb_build_object('kind','already_saved','searchId',saved_id);
  END IF;
  RETURN jsonb_build_object('kind','saved','searchId',saved_id);
END;
$function$;
ALTER FUNCTION public.rinovyx_save_buyer_search(text,text) OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_save_buyer_search(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_save_buyer_search(text,text) TO infinyx_app;

CREATE FUNCTION public.rinovyx_delete_buyer_saved_search(requested_search_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid; removed_count integer;
BEGIN
  actor := public.rinovyx_buyer_engagement_actor();
  IF requested_search_id IS NULL THEN
    RAISE EXCEPTION 'Invalid saved search id' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.rinovyx_buyer_saved_searches
   WHERE buyer_user_id = actor AND search_id = requested_search_id;
  GET DIAGNOSTICS removed_count = ROW_COUNT;
  RETURN jsonb_build_object('kind',CASE WHEN removed_count = 1 THEN 'removed' ELSE 'not_saved' END);
END;
$function$;
ALTER FUNCTION public.rinovyx_delete_buyer_saved_search(uuid) OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_delete_buyer_saved_search(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_delete_buyer_saved_search(uuid) TO infinyx_app;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_buyer_engagement_executor;
REVOKE SET OPTION FOR infinyx_rinovyx_buyer_engagement_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error("Migration 179 is forward-only. Buyer growth preferences and saved searches contain user-owned state.");
};
