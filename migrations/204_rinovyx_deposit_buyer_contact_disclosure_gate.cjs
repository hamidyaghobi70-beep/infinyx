exports.shorthands = undefined;

/**
 * Deposit storefront orders intentionally keep buyer_contact_shared_at NULL.
 * The buyer's explicit consent is captured by the immutable storefront-deposit-v1
 * terms acceptance; the verified deposit event is the disclosure boundary.
 * This replaces the legacy timestamp gate that prevented contact disclosure
 * for every valid V1 deposit order.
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
       AND orders.buyer_terms_version = 'storefront-deposit-v1'
       AND orders.buyer_terms_accepted_at IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events rejected
          WHERE rejected.tenant_id = orders.tenant_id
            AND rejected.order_id = orders.order_id
            AND rejected.event_type = 'seller_rejected'
       )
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
       AND orders.buyer_terms_version IN ('storefront-direct-settlement-v1', 'storefront-deposit-v1')
       AND orders.buyer_terms_accepted_at IS NOT NULL
       AND orders.buyer_shipping_details_shared_at IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.rinovyx_deposit_ledger_events rejected
          WHERE rejected.tenant_id = orders.tenant_id
            AND rejected.order_id = orders.order_id
            AND rejected.event_type = 'seller_rejected'
       )
       AND (
         (
           orders.buyer_terms_version = 'storefront-deposit-v1'
           AND EXISTS (
             SELECT 1 FROM public.rinovyx_deposit_ledger_events event
              WHERE event.tenant_id = orders.tenant_id
                AND event.order_id = orders.order_id
                AND event.event_type = 'deposit_verified'
           )
         )
         OR (
           orders.buyer_terms_version = 'storefront-direct-settlement-v1'
           AND orders.status IN ('confirmed', 'fulfilled')
         )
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

  REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) TO infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 204 is forward-only: verified-deposit buyer contact disclosure must not be reverted to the legacy timestamp gate.');
};
