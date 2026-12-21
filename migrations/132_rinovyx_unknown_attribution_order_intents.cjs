exports.shorthands = undefined;

/**
 * Allows otherwise valid deposit order intents to proceed when attribution
 * evidence is absent, malformed, expired, replayed, or no longer eligible.
 * A valid, tenant-bound, unconsumed proof is still consumed atomically by the
 * existing order trigger. Unknown provenance leaves the transaction-local
 * proof context empty and therefore does not unlock buyer contact disclosure.
 */
exports.up = pgm => {
  pgm.sql(`
    DO $migration$
    DECLARE
      function_definition text;
      original_validation text := $old$
         OR requested_attribution_proof_digest IS NULL
         OR requested_attribution_proof_digest !~ '^[a-f0-9]{64}$'
      $old$;
      relaxed_validation text := $new$
         OR (requested_attribution_proof_digest IS NOT NULL
             AND requested_attribution_proof_digest <> ''
             AND requested_attribution_proof_digest !~ '^[a-f0-9]{64}$')
      $new$;
      original_proof_block text := $old$
      IF NOT EXISTS (
        SELECT 1
          FROM public.rinovyx_storefront_attribution_proofs proof
          JOIN public.rinovyx_growth_links growth_link
            ON growth_link.tenant_id = proof.tenant_id
           AND growth_link.link_id = proof.link_id
         WHERE proof.proof_digest_hex = requested_attribution_proof_digest
           AND proof.tenant_id = store_row.id
           AND proof.consumed_at IS NULL
           AND proof.expires_at > clock_timestamp()
           AND growth_link.disabled_at IS NULL
           AND (growth_link.expires_at IS NULL OR growth_link.expires_at > clock_timestamp())
           AND growth_link.channel IN ('seller_social','customer_referral','seller_referral','partner','offline_qr')
      ) THEN
        RAISE EXCEPTION 'Seller social referral proof is invalid or expired' USING ERRCODE = '42501';
      END IF;
      PERFORM set_config('app.rinovyx_attribution_proof_digest', requested_attribution_proof_digest, true);
      $old$;
      replacement_proof_block text := $new$
      IF requested_attribution_proof_digest IS NOT NULL
         AND requested_attribution_proof_digest <> ''
         AND EXISTS (
           SELECT 1
             FROM public.rinovyx_storefront_attribution_proofs proof
             JOIN public.rinovyx_growth_links growth_link
               ON growth_link.tenant_id = proof.tenant_id
              AND growth_link.link_id = proof.link_id
            WHERE proof.proof_digest_hex = requested_attribution_proof_digest
              AND proof.tenant_id = store_row.id
              AND proof.consumed_at IS NULL
              AND proof.expires_at > clock_timestamp()
              AND growth_link.disabled_at IS NULL
              AND (growth_link.expires_at IS NULL OR growth_link.expires_at > clock_timestamp())
              AND growth_link.channel = 'seller_social'
         ) THEN
        PERFORM set_config('app.rinovyx_attribution_proof_digest', requested_attribution_proof_digest, true);
      ELSE
        PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
      END IF;
      $new$;
      order_insert_start_marker text := $marker$-- Migration 100's BEFORE INSERT trigger records the buyer's explicit$marker$;
      order_insert_end_marker text := $marker$PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);$marker$;
      order_insert_start integer;
      order_insert_end integer;
      original_order_insert text;
      replacement_order_insert text := $new$
      -- Migration 100's BEFORE INSERT trigger records the buyer's explicit
      -- shipping-details consent from this transaction-local ciphertext.
      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', buyer_address, true);
      PERFORM set_config('app.rinovyx_order_intent_authorized', 'v1', true);

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes, buyer_terms_version, buyer_terms_accepted_at,
         buyer_contact_shared_at)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes,
         buyer_terms_version, clock_timestamp(), NULL);
      PERFORM set_config('app.rinovyx_order_intent_authorized', '', true);
      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
      $new$;
    BEGIN
      SELECT pg_get_functiondef(
        'public.rinovyx_submit_encrypted_deposit_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)'::regprocedure
      ) INTO function_definition;

      IF position(original_validation IN function_definition) = 0 THEN
        RAISE EXCEPTION 'Expected attribution digest validation was not found';
      END IF;
      function_definition := replace(function_definition, original_validation, relaxed_validation);

      IF position(original_proof_block IN function_definition) = 0 THEN
        RAISE EXCEPTION 'Expected original attribution proof block was not found';
      END IF;
      order_insert_start := strpos(function_definition, order_insert_start_marker);
      order_insert_end := strpos(function_definition, order_insert_end_marker);
      IF order_insert_start = 0 OR order_insert_end = 0
         OR order_insert_end <= order_insert_start
         OR length(function_definition) - length(replace(function_definition, order_insert_start_marker, '')) <> length(order_insert_start_marker)
         OR length(function_definition) - length(replace(function_definition, order_insert_end_marker, '')) <> length(order_insert_end_marker) THEN
        RAISE EXCEPTION 'Expected unique order insert boundary markers were not found';
      END IF;
      original_order_insert := substring(
        function_definition
        FROM order_insert_start
        FOR order_insert_end - order_insert_start + length(order_insert_end_marker)
      );
      function_definition := replace(function_definition, original_proof_block, replacement_proof_block);
      function_definition := replace(function_definition, original_order_insert, replacement_order_insert);

      EXECUTE function_definition;
    END;
    $migration$;
  `);
};

exports.down = pgm => {
  pgm.sql(`
    DO $migration$
    DECLARE
      function_definition text;
      relaxed_validation text := $new$
         OR (requested_attribution_proof_digest IS NOT NULL
             AND requested_attribution_proof_digest <> ''
             AND requested_attribution_proof_digest !~ '^[a-f0-9]{64}$')
      $new$;
      original_validation text := $old$
         OR requested_attribution_proof_digest IS NULL
         OR requested_attribution_proof_digest !~ '^[a-f0-9]{64}$'
      $old$;
      replacement_proof_block text := $new$
      IF requested_attribution_proof_digest IS NOT NULL
         AND requested_attribution_proof_digest <> ''
         AND EXISTS (
           SELECT 1
             FROM public.rinovyx_storefront_attribution_proofs proof
             JOIN public.rinovyx_growth_links growth_link
               ON growth_link.tenant_id = proof.tenant_id
              AND growth_link.link_id = proof.link_id
            WHERE proof.proof_digest_hex = requested_attribution_proof_digest
              AND proof.tenant_id = store_row.id
              AND proof.consumed_at IS NULL
              AND proof.expires_at > clock_timestamp()
              AND growth_link.disabled_at IS NULL
              AND (growth_link.expires_at IS NULL OR growth_link.expires_at > clock_timestamp())
              AND growth_link.channel = 'seller_social'
         ) THEN
        PERFORM set_config('app.rinovyx_attribution_proof_digest', requested_attribution_proof_digest, true);
      ELSE
        PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
      END IF;
      $new$;
      original_proof_block text := $old$
      IF NOT EXISTS (
        SELECT 1
          FROM public.rinovyx_storefront_attribution_proofs proof
          JOIN public.rinovyx_growth_links growth_link
            ON growth_link.tenant_id = proof.tenant_id
           AND growth_link.link_id = proof.link_id
         WHERE proof.proof_digest_hex = requested_attribution_proof_digest
           AND proof.tenant_id = store_row.id
           AND proof.consumed_at IS NULL
           AND proof.expires_at > clock_timestamp()
           AND growth_link.disabled_at IS NULL
           AND (growth_link.expires_at IS NULL OR growth_link.expires_at > clock_timestamp())
           AND growth_link.channel IN ('seller_social','customer_referral','seller_referral','partner','offline_qr')
      ) THEN
        RAISE EXCEPTION 'Seller social referral proof is invalid or expired' USING ERRCODE = '42501';
      END IF;
      PERFORM set_config('app.rinovyx_attribution_proof_digest', requested_attribution_proof_digest, true);
      $old$;
      replacement_order_insert text := $new$
      -- Migration 100's BEFORE INSERT trigger records the buyer's explicit
      -- shipping-details consent from this transaction-local ciphertext.
      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', buyer_address, true);
      PERFORM set_config('app.rinovyx_order_intent_authorized', 'v1', true);

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes, buyer_terms_version, buyer_terms_accepted_at,
         buyer_contact_shared_at)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes,
         buyer_terms_version, clock_timestamp(), NULL);
      PERFORM set_config('app.rinovyx_order_intent_authorized', '', true);
      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
      $new$;
      replacement_order_insert text;
      order_insert_start_marker text := $marker$-- Migration 100's BEFORE INSERT trigger records the buyer's explicit$marker$;
      order_insert_end_marker text := $marker$PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);$marker$;
      order_insert_start integer;
      order_insert_end integer;
      original_order_insert text := $old$
      -- Migration 100's BEFORE INSERT trigger records the buyer's explicit
      -- shipping-details consent from this transaction-local ciphertext.
      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', buyer_address, true);

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes, buyer_terms_version, buyer_terms_accepted_at,
         buyer_contact_shared_at)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes,
         buyer_terms_version, clock_timestamp(), NULL);
      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
      $old$;
    BEGIN
      SELECT pg_get_functiondef(
        'public.rinovyx_submit_encrypted_deposit_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)'::regprocedure
      ) INTO function_definition;
      order_insert_start := strpos(function_definition, order_insert_start_marker);
      order_insert_end := strpos(function_definition, order_insert_end_marker);
      IF position(relaxed_validation IN function_definition) = 0
         OR position(replacement_proof_block IN function_definition) = 0
         OR order_insert_start = 0 OR order_insert_end = 0
         OR order_insert_end <= order_insert_start
         OR length(function_definition) - length(replace(function_definition, order_insert_start_marker, '')) <> length(order_insert_start_marker)
         OR length(function_definition) - length(replace(function_definition, order_insert_end_marker, '')) <> length(order_insert_end_marker) THEN
        RAISE EXCEPTION 'Migration 132 rollback preconditions were not met';
      END IF;
      replacement_order_insert := substring(
        function_definition
        FROM order_insert_start
        FOR order_insert_end - order_insert_start + length(order_insert_end_marker)
      );
      function_definition := replace(function_definition, relaxed_validation, original_validation);
      function_definition := replace(function_definition, replacement_proof_block, original_proof_block);
      function_definition := replace(function_definition, replacement_order_insert, original_order_insert);
      EXECUTE function_definition;
    END;
    $migration$;
  `);
};
