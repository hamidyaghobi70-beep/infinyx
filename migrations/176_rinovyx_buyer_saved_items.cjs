exports.shorthands = undefined;

/**
 * Buyer-owned, cross-seller saved products and saved storefronts.
 * All reads and writes are bound to app.user_id and return public catalogue
 * fields only. Hidden/unpublished products and stores are never exposed.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regclass('public.rinovyx_buyer_saved_products') IS NOT NULL
     OR to_regclass('public.rinovyx_buyer_saved_sellers') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'infinyx_rinovyx_buyer_engagement_executor'
     ) THEN
    RAISE EXCEPTION 'Buyer saved-item objects already exist; refusing unknown schema';
  END IF;
  IF to_regclass('public.users') IS NULL
     OR to_regclass('public.products') IS NULL
     OR to_regclass('public.tenants') IS NULL THEN
    RAISE EXCEPTION 'Buyer saved-item prerequisites are missing';
  END IF;
END;
$preflight$;

CREATE ROLE infinyx_rinovyx_buyer_engagement_executor
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
GRANT USAGE ON SCHEMA public TO infinyx_rinovyx_buyer_engagement_executor;
GRANT SELECT (
  tenant_id, product_id, name, description, category_code, price_minor_units,
  archived_at, availability_status, stock_quantity
) ON public.products TO infinyx_rinovyx_buyer_engagement_executor;
GRANT SELECT (
  id, storefront_status, storefront_slug, currency_code,
  currency_minor_unit_exponent, name, business_description
) ON public.tenants TO infinyx_rinovyx_buyer_engagement_executor;

CREATE UNIQUE INDEX products_tenant_product_identity_unique
  ON public.products (tenant_id, product_id);

CREATE TABLE public.rinovyx_buyer_saved_products (
  buyer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  tenant_id text NOT NULL,
  product_id uuid NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (buyer_user_id, product_id),
  FOREIGN KEY (tenant_id, product_id)
    REFERENCES public.products(tenant_id, product_id) ON DELETE RESTRICT
);

CREATE TABLE public.rinovyx_buyer_saved_sellers (
  buyer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (buyer_user_id, tenant_id)
);

CREATE INDEX rinovyx_buyer_saved_products_history_idx
  ON public.rinovyx_buyer_saved_products (buyer_user_id, saved_at DESC, product_id DESC);
CREATE INDEX rinovyx_buyer_saved_sellers_history_idx
  ON public.rinovyx_buyer_saved_sellers (buyer_user_id, saved_at DESC, tenant_id ASC);

ALTER TABLE public.rinovyx_buyer_saved_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_saved_products FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_buyer_saved_products_owner_scope
  ON public.rinovyx_buyer_saved_products
  USING (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''))
  WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''));

ALTER TABLE public.rinovyx_buyer_saved_sellers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rinovyx_buyer_saved_sellers FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_buyer_saved_sellers_owner_scope
  ON public.rinovyx_buyer_saved_sellers
  USING (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''))
  WITH CHECK (buyer_user_id::text = NULLIF(current_setting('app.user_id', true), ''));

REVOKE ALL ON public.rinovyx_buyer_saved_products, public.rinovyx_buyer_saved_sellers
  FROM PUBLIC, infinyx_app;
GRANT SELECT, INSERT, DELETE ON public.rinovyx_buyer_saved_products,
  public.rinovyx_buyer_saved_sellers
  TO infinyx_rinovyx_buyer_engagement_executor;

GRANT infinyx_rinovyx_buyer_engagement_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_buyer_engagement_executor;
SET LOCAL ROLE infinyx_rinovyx_buyer_engagement_executor;
CREATE FUNCTION public.rinovyx_buyer_engagement_actor()
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid;
BEGIN
  BEGIN
    actor := NULLIF(current_setting('app.user_id', true), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Authenticated buyer context required' USING ERRCODE = '42501';
  END;
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authenticated buyer context required' USING ERRCODE = '42501';
  END IF;
  RETURN actor;
END;
$function$;
ALTER FUNCTION public.rinovyx_buyer_engagement_actor() OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_buyer_engagement_actor() FROM PUBLIC;

CREATE FUNCTION public.rinovyx_save_buyer_product(requested_product_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid; result_kind text;
BEGIN
  actor := public.rinovyx_buyer_engagement_actor();
  IF requested_product_id IS NULL THEN
    RAISE EXCEPTION 'Product is required' USING ERRCODE = '22023';
  END IF;
  WITH eligible AS MATERIALIZED (
    SELECT p.tenant_id,p.product_id
      FROM public.products p
      JOIN public.tenants t ON t.id = p.tenant_id
     WHERE p.product_id = requested_product_id
       AND t.storefront_status = 'published'
       AND t.storefront_slug IS NOT NULL
       AND p.archived_at IS NULL
       AND p.availability_status = 'active'
       AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
  ),
  inserted AS (
    INSERT INTO public.rinovyx_buyer_saved_products(buyer_user_id,tenant_id,product_id)
    SELECT actor,eligible.tenant_id,eligible.product_id FROM eligible
    ON CONFLICT (buyer_user_id,product_id) DO NOTHING
    RETURNING 1
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM eligible) THEN 'not_available'
    WHEN EXISTS (SELECT 1 FROM inserted) THEN 'saved'
    ELSE 'already_saved'
  END INTO result_kind;
  RETURN jsonb_build_object('kind',result_kind);
END;
$function$;
ALTER FUNCTION public.rinovyx_save_buyer_product(uuid) OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_save_buyer_product(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_save_buyer_product(uuid) TO infinyx_app;

CREATE FUNCTION public.rinovyx_unsave_buyer_product(requested_product_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid; removed_count integer;
BEGIN
  actor := public.rinovyx_buyer_engagement_actor();
  IF requested_product_id IS NULL THEN
    RAISE EXCEPTION 'Product is required' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.rinovyx_buyer_saved_products
   WHERE buyer_user_id = actor AND product_id = requested_product_id;
  GET DIAGNOSTICS removed_count = ROW_COUNT;
  RETURN jsonb_build_object('kind',CASE WHEN removed_count = 1 THEN 'removed' ELSE 'not_saved' END);
END;
$function$;
ALTER FUNCTION public.rinovyx_unsave_buyer_product(uuid) OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_unsave_buyer_product(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_unsave_buyer_product(uuid) TO infinyx_app;

CREATE FUNCTION public.rinovyx_save_buyer_seller(requested_storefront_slug text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid; result_kind text;
BEGIN
  actor := public.rinovyx_buyer_engagement_actor();
  IF requested_storefront_slug IS NULL OR requested_storefront_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$' THEN
    RAISE EXCEPTION 'Invalid public storefront slug' USING ERRCODE = '22023';
  END IF;
  WITH eligible AS MATERIALIZED (
    SELECT id FROM public.tenants
     WHERE storefront_slug = requested_storefront_slug
       AND storefront_status = 'published'
  ),
  inserted AS (
    INSERT INTO public.rinovyx_buyer_saved_sellers(buyer_user_id,tenant_id)
    SELECT actor,eligible.id FROM eligible
    ON CONFLICT (buyer_user_id,tenant_id) DO NOTHING
    RETURNING 1
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM eligible) THEN 'not_available'
    WHEN EXISTS (SELECT 1 FROM inserted) THEN 'saved'
    ELSE 'already_saved'
  END INTO result_kind;
  RETURN jsonb_build_object('kind',result_kind);
END;
$function$;
ALTER FUNCTION public.rinovyx_save_buyer_seller(text) OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_save_buyer_seller(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_save_buyer_seller(text) TO infinyx_app;

CREATE FUNCTION public.rinovyx_unsave_buyer_seller(requested_tenant_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid; removed_count integer;
BEGIN
  actor := public.rinovyx_buyer_engagement_actor();
  IF requested_tenant_id IS NULL OR length(btrim(requested_tenant_id)) NOT BETWEEN 1 AND 128
     OR requested_tenant_id <> btrim(requested_tenant_id)
     OR requested_tenant_id ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Invalid seller identifier' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.rinovyx_buyer_saved_sellers
   WHERE buyer_user_id = actor AND tenant_id = requested_tenant_id;
  GET DIAGNOSTICS removed_count = ROW_COUNT;
  RETURN jsonb_build_object('kind',CASE WHEN removed_count = 1 THEN 'removed' ELSE 'not_saved' END);
END;
$function$;
ALTER FUNCTION public.rinovyx_unsave_buyer_seller(text) OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_unsave_buyer_seller(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_unsave_buyer_seller(text) TO infinyx_app;

CREATE FUNCTION public.rinovyx_list_buyer_saved_items(requested_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE actor uuid;
BEGIN
  actor := public.rinovyx_buyer_engagement_actor();
  IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid saved-item limit' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'products',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'productId',p.product_id::text,
        'tenantId',p.tenant_id,
        'name',p.name,
        'description',p.description,
        'categoryCode',p.category_code,
        'priceMinorUnits',p.price_minor_units::text,
        'currencyCode',t.currency_code,
        'currencyMinorUnitExponent',t.currency_minor_unit_exponent,
        'storeSlug',t.storefront_slug,
        'storeName',t.name,
        'savedAt',sp.saved_at
      ) ORDER BY sp.saved_at DESC,p.product_id DESC)
      FROM (
        SELECT buyer_user_id,tenant_id,product_id,saved_at
          FROM public.rinovyx_buyer_saved_products
         WHERE buyer_user_id = actor
         ORDER BY saved_at DESC,product_id DESC
         LIMIT requested_limit
      ) sp
      JOIN public.products p ON p.tenant_id = sp.tenant_id AND p.product_id = sp.product_id
      JOIN public.tenants t ON t.id = p.tenant_id
      WHERE t.storefront_status = 'published'
        AND t.storefront_slug IS NOT NULL
        AND p.archived_at IS NULL
        AND p.availability_status = 'active'
        AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
    ),'[]'::jsonb),
    'sellers',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'tenantId',t.id,
        'storeSlug',t.storefront_slug,
        'storeName',t.name,
        'businessDescription',t.business_description,
        'savedAt',ss.saved_at
      ) ORDER BY ss.saved_at DESC,t.id ASC)
      FROM (
        SELECT buyer_user_id,tenant_id,saved_at
          FROM public.rinovyx_buyer_saved_sellers
         WHERE buyer_user_id = actor
         ORDER BY saved_at DESC,tenant_id ASC
         LIMIT requested_limit
      ) ss
      JOIN public.tenants t ON t.id = ss.tenant_id
      WHERE t.storefront_status = 'published' AND t.storefront_slug IS NOT NULL
    ),'[]'::jsonb),
    'limit',requested_limit
  );
END;
$function$;
ALTER FUNCTION public.rinovyx_list_buyer_saved_items(integer) OWNER TO infinyx_rinovyx_buyer_engagement_executor;
REVOKE ALL ON FUNCTION public.rinovyx_list_buyer_saved_items(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_list_buyer_saved_items(integer) TO infinyx_app;

COMMENT ON FUNCTION public.rinovyx_list_buyer_saved_items(integer) IS
  'Returns bounded public projections of the authenticated buyer saved products and storefronts only.';
RESET ROLE;
COMMENT ON TABLE public.rinovyx_buyer_saved_products IS
  'Buyer-owned saved product references across all published RINOVYX marketplace sellers; never stores private seller or buyer data.';
COMMENT ON TABLE public.rinovyx_buyer_saved_sellers IS
  'Buyer-owned saved storefront references across the public RINOVYX marketplace.';
  REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_buyer_engagement_executor;
  REVOKE SET OPTION FOR infinyx_rinovyx_buyer_engagement_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 176 is forward-only to preserve buyer engagement preferences and history.');
};
