exports.shorthands = undefined;

/**
 * Versioned buyer-facing direct-settlement terms for the restored buyer
 * payment-evidence requirement. The legacy V1 order-intent function remains
 * an internal compatibility primitive; this wrapper records terms V2.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.orders
      DROP CONSTRAINT IF EXISTS orders_storefront_buyer_terms_pair,
      DROP CONSTRAINT IF EXISTS orders_storefront_contact_consent_pair;

    ALTER TABLE public.orders
      ADD CONSTRAINT orders_storefront_buyer_terms_pair CHECK (
        (buyer_terms_version IS NULL AND buyer_terms_accepted_at IS NULL)
        OR (
          buyer_terms_version IN (
            'storefront-buyer-terms-v1',
            'storefront-direct-settlement-v1',
            'storefront-direct-settlement-v2'
          )
          AND buyer_terms_accepted_at IS NOT NULL
        )
      ),
      ADD CONSTRAINT orders_storefront_contact_consent_pair CHECK (
        (buyer_terms_version IN ('storefront-direct-settlement-v1', 'storefront-direct-settlement-v2')
          AND buyer_contact_shared_at IS NOT NULL)
        OR (
          buyer_terms_version IS DISTINCT FROM 'storefront-direct-settlement-v1'
          AND buyer_terms_version IS DISTINCT FROM 'storefront-direct-settlement-v2'
          AND buyer_contact_shared_at IS NULL
        )
      );

    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token_v2(
      requested_slug text,
      buyer_name text,
      buyer_email text,
      buyer_phone text,
      buyer_notes text,
      requested_items jsonb,
      request_idempotency_key text,
      request_digest text,
      requested_buyer_terms_version text,
      contact_sharing_accepted boolean,
      requested_buyer_token_hash_hex text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      outcome jsonb;
      target_order_id uuid;
      target_tenant_id text;
      existing_token_hash bytea;
    BEGIN
      IF requested_buyer_terms_version IS DISTINCT FROM 'storefront-direct-settlement-v2'
         OR requested_buyer_token_hash_hex IS NULL
         OR requested_buyer_token_hash_hex !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Invalid direct-settlement terms or buyer receipt token hash'
          USING ERRCODE = '22023';
      END IF;

      outcome := public.rinovyx_submit_encrypted_direct_settlement_order_intent(
        requested_slug, buyer_name, buyer_email, buyer_phone, buyer_notes,
        requested_items, request_idempotency_key, request_digest,
        'storefront-direct-settlement-v1', contact_sharing_accepted
      );

      IF jsonb_typeof(outcome) IS DISTINCT FROM 'object'
         OR COALESCE(outcome ->> 'orderId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
         OR jsonb_typeof(outcome -> 'replayed') IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'Order intent returned an invalid result' USING ERRCODE = '55000';
      END IF;
      target_order_id := (outcome ->> 'orderId')::uuid;

      UPDATE public.orders
         SET buyer_terms_version = 'storefront-direct-settlement-v2'
       WHERE order_id = target_order_id
         AND order_origin = 'storefront'
         AND buyer_contact_shared_at IS NOT NULL
         AND buyer_terms_version = 'storefront-direct-settlement-v1';

      SELECT orders.tenant_id
        INTO target_tenant_id
        FROM public.orders
       WHERE orders.order_id = target_order_id
         AND orders.order_origin = 'storefront'
         AND orders.buyer_terms_version = 'storefront-direct-settlement-v2'
         AND orders.buyer_contact_shared_at IS NOT NULL
       FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Direct-settlement V2 order token target not found' USING ERRCODE = '42501';
      END IF;

      SELECT confirmation.token_hash
        INTO existing_token_hash
        FROM public.rinovyx_public_order_receipt_confirmations confirmation
       WHERE confirmation.tenant_id = target_tenant_id
         AND confirmation.order_id = target_order_id
       FOR UPDATE;

      IF FOUND THEN
        IF existing_token_hash IS DISTINCT FROM decode(requested_buyer_token_hash_hex, 'hex') THEN
          RAISE EXCEPTION 'Buyer receipt token does not match the idempotent V2 order request'
            USING ERRCODE = '23505';
        END IF;
      ELSE
        INSERT INTO public.rinovyx_public_order_receipt_confirmations
          (confirmation_id, tenant_id, order_id, token_hash, expires_at)
        VALUES
          (gen_random_uuid(), target_tenant_id, target_order_id,
           decode(requested_buyer_token_hash_hex, 'hex'),
           clock_timestamp() + interval '180 days');
      END IF;

      RETURN outcome || jsonb_build_object('buyerReceiptTokenIssued', true);
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token_v2(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token_v2(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) TO infinyx_app;

    COMMENT ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token_v2(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) IS 'V2 buyer terms explicitly require buyer-submitted payment evidence before commission eligibility; token hash is stored, raw token is never persisted.';
  `);
};

exports.down = () => {
  throw new Error('Migration 085 is forward-only because accepted buyer terms and token issuance are immutable order evidence.');
};
