exports.shorthands = undefined;

/**
 * A manually verified deposit makes the order visible and unlocks order-scoped
 * contact details immediately, even while the seller's separate acceptance
 * action is pending. Buyer status explicitly distinguishes these states.
 */
exports.up = pgm => pgm.sql(`
  CREATE OR REPLACE FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(
    requested_tenant_id text,
    requested_order_id uuid
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    customer_identifier uuid;
    contact_row record;
  BEGIN
    IF requested_tenant_id IS NULL
       OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
      RAISE EXCEPTION 'Buyer contact tenant context mismatch' USING ERRCODE = '42501';
    END IF;

    SELECT orders.customer_id
      INTO customer_identifier
      FROM public.orders
     WHERE orders.tenant_id = requested_tenant_id
       AND orders.order_id = requested_order_id
       AND orders.order_origin = 'storefront'
       AND orders.status IN ('draft', 'confirmed', 'fulfilled')
       AND orders.cancelled_at IS NULL
       AND orders.buyer_contact_shared_at IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events event
          WHERE event.tenant_id = orders.tenant_id
            AND event.order_id = orders.order_id
            AND event.event_type = 'deposit_verified'
       );
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;

    SELECT buyer_name_ciphertext, buyer_phone_ciphertext
      INTO contact_row
      FROM public.rinovyx_private_buyer_contacts
     WHERE tenant_id = requested_tenant_id
       AND customer_id = customer_identifier;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;

    RETURN jsonb_build_object(
      'name', contact_row.buyer_name_ciphertext,
      'phone', contact_row.buyer_phone_ciphertext
    );
  END;
  $function$;

  CREATE OR REPLACE FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(
    requested_tenant_id text,
    requested_order_id uuid
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    customer_identifier uuid;
    shipping_row record;
  BEGIN
    IF requested_tenant_id IS NULL
       OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
      RAISE EXCEPTION 'Buyer shipping-details tenant context mismatch' USING ERRCODE = '42501';
    END IF;

    SELECT orders.customer_id
      INTO customer_identifier
      FROM public.orders
     WHERE orders.tenant_id = requested_tenant_id
       AND orders.order_id = requested_order_id
       AND orders.order_origin = 'storefront'
       AND orders.status IN ('draft', 'confirmed', 'fulfilled')
       AND orders.cancelled_at IS NULL
       AND orders.buyer_shipping_details_shared_at IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events event
          WHERE event.tenant_id = orders.tenant_id
            AND event.order_id = orders.order_id
            AND event.event_type = 'deposit_verified'
       );
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;

    SELECT buyer_name_ciphertext, buyer_phone_ciphertext,
           buyer_address_ciphertext, buyer_postal_code_ciphertext
      INTO shipping_row
      FROM public.rinovyx_private_buyer_contacts
     WHERE tenant_id = requested_tenant_id
       AND customer_id = customer_identifier;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;

    RETURN jsonb_build_object(
      'name', shipping_row.buyer_name_ciphertext,
      'phone', shipping_row.buyer_phone_ciphertext,
      'address', shipping_row.buyer_address_ciphertext,
      'postalCode', shipping_row.buyer_postal_code_ciphertext
    );
  END;
  $function$;

  CREATE OR REPLACE FUNCTION public.rinovyx_get_buyer_seller_contact(requested_token_hash bytea)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    credential_row record;
    contact_row record;
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32 THEN
      RETURN NULL;
    END IF;

    SELECT tenant_id, order_id, expires_at
      INTO credential_row
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash;

    IF NOT FOUND OR credential_row.expires_at <= clock_timestamp() THEN
      RETURN NULL;
    END IF;

    SELECT tenant.business_city, tenant.public_business_phone,
           tenant.public_business_email, tenant.website_url,
           tenant.business_delivery_address_ciphertext
      INTO contact_row
      FROM public.orders orders
      JOIN public.tenants tenant ON tenant.id = orders.tenant_id
     WHERE orders.tenant_id = credential_row.tenant_id
       AND orders.order_id = credential_row.order_id
       AND orders.order_origin = 'storefront'
       AND orders.status IN ('draft', 'confirmed', 'fulfilled')
       AND orders.cancelled_at IS NULL
       AND EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events event
          WHERE event.tenant_id = orders.tenant_id
            AND event.order_id = orders.order_id
            AND event.event_type = 'deposit_verified'
       );
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;

    RETURN jsonb_build_object(
      'city', contact_row.business_city,
      'phone', contact_row.public_business_phone,
      'email', contact_row.public_business_email,
      'websiteUrl', contact_row.website_url,
      'deliveryAddressCiphertext', contact_row.business_delivery_address_ciphertext
    );
  END;
  $function$;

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
      'depositVerifiedAt', (
        SELECT event.occurred_at
          FROM public.rinovyx_deposit_ledger_events event
         WHERE event.tenant_id = orders.tenant_id
           AND event.order_id = orders.order_id
           AND event.event_type = 'deposit_verified'
         ORDER BY event.occurred_at, event.event_id
         LIMIT 1
      ),
      'sellerDeliveryDueAt', (
        SELECT event.occurred_at + interval '72 hours'
          FROM public.rinovyx_deposit_ledger_events event
         WHERE event.tenant_id = orders.tenant_id
           AND event.order_id = orders.order_id
           AND event.event_type = 'deposit_verified'
         ORDER BY event.occurred_at, event.event_id
         LIMIT 1
      ),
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

  REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) TO infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) TO infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_seller_contact(bytea) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_seller_contact(bytea) TO infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_get_public_order_status(bytea) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_status(bytea) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 145 is forward-only: verified deposit approval remains the contact and delivery-visibility boundary.');
};
