exports.shorthands = undefined;

/**
 * Issues the buyer-held, one-time physical-delivery confirmation credential
 * for V1 direct-settlement storefront order intents. The raw token is never
 * persisted; only its SHA-256 digest is stored in migration 054's table.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_issue_buyer_delivery_confirmation(
      p_order_id uuid, p_idempotency_key text, p_token_hash bytea
    ) RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      intent_row record;
      inserted_count integer;
    BEGIN
      IF p_order_id IS NULL OR p_idempotency_key IS NULL
         OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
         OR p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
        RETURN false;
      END IF;

      SELECT intent.tenant_id, intent.order_id
        INTO intent_row
        FROM public.rinovyx_public_storefront_order_intents intent
        JOIN public.orders orders
          ON orders.tenant_id = intent.tenant_id
         AND orders.order_id = intent.order_id
       WHERE intent.order_id = p_order_id
         AND intent.idempotency_key = p_idempotency_key
         AND orders.order_origin = 'storefront'
       FOR UPDATE OF intent, orders;
      IF NOT FOUND THEN
        RETURN false;
      END IF;

      INSERT INTO public.rinovyx_public_order_receipt_confirmations
        (confirmation_id, tenant_id, order_id, token_hash, expires_at)
      VALUES
        (gen_random_uuid(), intent_row.tenant_id, intent_row.order_id,
         p_token_hash, clock_timestamp() + interval '180 days')
      ON CONFLICT (tenant_id, order_id) DO UPDATE
        SET token_hash = EXCLUDED.token_hash,
            expires_at = EXCLUDED.expires_at
      WHERE public.rinovyx_public_order_receipt_confirmations.confirmed_at IS NULL;

      GET DIAGNOSTICS inserted_count = ROW_COUNT;
      RETURN inserted_count = 1;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_issue_buyer_delivery_confirmation(uuid,text,bytea) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_issue_buyer_delivery_confirmation(uuid,text,bytea) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 106 is forward-only to preserve buyer delivery confirmation credentials.');
};
