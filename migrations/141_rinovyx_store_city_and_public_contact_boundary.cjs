exports.shorthands = undefined;

/**
 * Adds a seller-controlled public city label while keeping direct contact
 * channels private. Public storefront data is intentionally limited to the
 * store identity, city and published catalogue.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.tenants
      ADD COLUMN business_city varchar(100);

    ALTER TABLE public.tenants
      ADD CONSTRAINT tenants_business_city_shape
      CHECK (
        business_city IS NULL OR
        (business_city = btrim(business_city)
         AND char_length(business_city) BETWEEN 1 AND 100
         AND business_city !~ '[[:cntrl:]]')
      );

    CREATE OR REPLACE FUNCTION public.rinovyx_get_public_storefront(requested_slug text)
    RETURNS jsonb
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
      SELECT jsonb_build_object(
        'slug', t.storefront_slug,
        'name', t.name,
        'businessDescription', t.business_description,
        'businessCity', t.business_city,
        'timezone', t.timezone,
        'currencyCode', t.currency_code,
        'currencyMinorUnitExponent', t.currency_minor_unit_exponent,
        'products', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'productId', p.product_id::text,
            'name', p.name,
            'description', p.description,
            'categoryCode', p.category_code,
            'priceMinorUnits', p.price_minor_units::text,
            'currencyCode', t.currency_code,
            'currencyMinorUnitExponent', t.currency_minor_unit_exponent
          ) ORDER BY p.created_at DESC, p.product_id DESC)
          FROM public.products p
          WHERE p.tenant_id = t.id
            AND p.archived_at IS NULL
            AND p.availability_status = 'active'
            AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
        ), '[]'::jsonb)
      )
      FROM public.tenants t
      WHERE t.storefront_slug = requested_slug
        AND t.storefront_status = 'published'
      LIMIT 1;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_public_storefront(text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_storefront(text) TO infinyx_app;

    CREATE OR REPLACE FUNCTION public.rinovyx_get_public_order_status(requested_token_hash bytea)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      result jsonb;
    BEGIN
      IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32 THEN
        RETURN NULL;
      END IF;

      SELECT jsonb_build_object(
        'orderId', orders.order_id,
        'status', orders.status,
        'fulfillmentStatus', orders.fulfillment_status,
        'buyerReceivedAt', orders.buyer_received_at,
        'sellerDeliveryDueAt', CASE
          WHEN orders.order_origin = 'storefront'
           AND orders.confirmed_at IS NOT NULL
          THEN to_jsonb(orders.confirmed_at + interval '72 hours')
          ELSE 'null'::jsonb
        END,
        'currencyCode', orders.currency_code,
        'currencyMinorUnitExponent', orders.currency_minor_unit_exponent,
        'totalMinorUnits', COALESCE(snapshot.payable_total_minor_units, orders.total_minor_units)::text,
        'items', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'productName', item.product_name_snapshot,
            'quantity', item.quantity,
            'lineTotalMinorUnits', item.line_total_minor_units::text,
            'currencyCode', item.currency_code
          ) ORDER BY item.created_at, item.order_item_id)
          FROM public.order_items item
          WHERE item.tenant_id = orders.tenant_id AND item.order_id = orders.order_id
        ), '[]'::jsonb)
      )
      INTO result
      FROM public.rinovyx_public_order_receipt_confirmations confirmation
      JOIN public.orders orders
        ON orders.tenant_id = confirmation.tenant_id
       AND orders.order_id = confirmation.order_id
      LEFT JOIN public.rinovyx_order_financial_snapshots snapshot
        ON snapshot.tenant_id = orders.tenant_id
       AND snapshot.order_id = orders.order_id
      WHERE confirmation.token_hash = requested_token_hash
        AND confirmation.expires_at > clock_timestamp();

      RETURN result;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_public_order_status(bytea) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_status(bytea) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 141 is forward-only: public contact fields must not be restored to storefront responses.');
};
