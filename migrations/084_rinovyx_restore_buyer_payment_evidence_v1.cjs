exports.shorthands = undefined;

/**
 * Re-enables the narrowly scoped buyer evidence path for the Founder-approved
 * V1 direct-settlement contract. The buyer pays the seller directly, then
 * submits evidence to RINOVYX. Seller commission settlement remains separate.
 *
 * This is forward-only: migrations 078 and 080 remain in the immutable ledger.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token(
      requested_slug text,
      buyer_name text,
      buyer_email text,
      buyer_phone text,
      buyer_notes text,
      requested_items jsonb,
      request_idempotency_key text,
      request_digest text,
      buyer_terms_version text,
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
      IF requested_buyer_token_hash_hex IS NULL
         OR requested_buyer_token_hash_hex !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Invalid buyer receipt token hash' USING ERRCODE = '22023';
      END IF;

      outcome := public.rinovyx_submit_encrypted_direct_settlement_order_intent(
        requested_slug, buyer_name, buyer_email, buyer_phone, buyer_notes,
        requested_items, request_idempotency_key, request_digest,
        buyer_terms_version, contact_sharing_accepted
      );

      IF jsonb_typeof(outcome) IS DISTINCT FROM 'object'
         OR COALESCE(outcome ->> 'orderId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
         OR jsonb_typeof(outcome -> 'replayed') IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'Order intent returned an invalid result' USING ERRCODE = '55000';
      END IF;
      target_order_id := (outcome ->> 'orderId')::uuid;

      SELECT orders.tenant_id
        INTO target_tenant_id
        FROM public.orders
       WHERE orders.order_id = target_order_id
         AND orders.order_origin = 'storefront'
         AND orders.buyer_terms_version = 'storefront-direct-settlement-v1'
       FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Direct-settlement order token target not found' USING ERRCODE = '42501';
      END IF;

      SELECT confirmation.token_hash
        INTO existing_token_hash
        FROM public.rinovyx_public_order_receipt_confirmations confirmation
       WHERE confirmation.tenant_id = target_tenant_id
         AND confirmation.order_id = target_order_id
       FOR UPDATE;

      IF FOUND THEN
        IF existing_token_hash IS DISTINCT FROM decode(requested_buyer_token_hash_hex, 'hex') THEN
          RAISE EXCEPTION 'Buyer receipt token does not match the idempotent order request'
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

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) TO infinyx_app;

    REVOKE ALL ON public.rinovyx_public_order_receipt_confirmations FROM PUBLIC, infinyx_app;

    GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_status(bytea),
      public.rinovyx_confirm_public_order_receipt(bytea),
      public.rinovyx_record_buyer_receipt_evidence(bytea, text, text, bigint, bytea),
      public.rinovyx_get_buyer_receipt_evidence(bytea, uuid)
      TO infinyx_app;

    GRANT SELECT (evidence_id, tenant_id, order_id, evidence_status, submitted_at)
      ON public.rinovyx_private_buyer_receipt_evidence TO infinyx_app;

    COMMENT ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) IS 'Atomically creates/replays an encrypted direct-settlement order intent and binds its deterministic buyer receipt token hash. Raw token is never stored.';
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 084 is forward-only: revoking buyer evidence access would invalidate the Founder-approved V1 payment-evidence contract and historical evidence.'
  );
};
