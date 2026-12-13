exports.shorthands = undefined;

/**
 * Trusted, single-use seller referral proof for storefront order attribution.
 * Invalid or absent proofs leave acquisition provenance unknown. The existing
 * buyer-contact gate (migration 083) remains unchanged and fail-closed.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_storefront_attribution_proofs (
      proof_digest_hex varchar(64) PRIMARY KEY
        CHECK (proof_digest_hex ~ '^[a-f0-9]{64}$'),
      tenant_id text NOT NULL,
      link_id uuid NOT NULL,
      issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      consumed_order_id uuid,
      CONSTRAINT rinovyx_storefront_attribution_proof_expiry
        CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '30 minutes'),
      CONSTRAINT rinovyx_storefront_attribution_proof_consumption
        CHECK ((consumed_at IS NULL AND consumed_order_id IS NULL)
            OR (consumed_at IS NOT NULL AND consumed_order_id IS NOT NULL)),
      CONSTRAINT rinovyx_storefront_attribution_proof_link_fk
        FOREIGN KEY (tenant_id, link_id)
        REFERENCES public.rinovyx_growth_links(tenant_id, link_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_storefront_attribution_proof_order_fk
        FOREIGN KEY (tenant_id, consumed_order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT
    );

    CREATE INDEX rinovyx_storefront_attribution_proofs_expiry_idx
      ON public.rinovyx_storefront_attribution_proofs(expires_at)
      WHERE consumed_at IS NULL;

    ALTER TABLE public.rinovyx_storefront_attribution_proofs ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_storefront_attribution_proofs FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_storefront_attribution_proofs_tenant_scope
      ON public.rinovyx_storefront_attribution_proofs
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_storefront_attribution_proofs FROM PUBLIC, infinyx_app;

    CREATE FUNCTION public.rinovyx_issue_storefront_attribution_proof(
      requested_slug text,
      requested_link_code varchar(24),
      requested_proof_digest_hex text
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      resolved_tenant_id text;
      resolved_link_id uuid;
    BEGIN
      IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
         OR requested_link_code IS NULL OR requested_link_code !~ '^[A-F0-9]{16,24}$'
         OR requested_proof_digest_hex IS NULL
         OR requested_proof_digest_hex !~ '^[a-f0-9]{64}$' THEN
        RETURN false;
      END IF;

      SELECT tenant.id, growth_link.link_id
        INTO resolved_tenant_id, resolved_link_id
        FROM public.tenants tenant
        JOIN public.rinovyx_growth_links growth_link
          ON growth_link.tenant_id = tenant.id
       WHERE tenant.storefront_slug = requested_slug
         AND tenant.storefront_status = 'published'
         AND growth_link.link_code = requested_link_code
         AND growth_link.disabled_at IS NULL
         AND (growth_link.expires_at IS NULL OR growth_link.expires_at > clock_timestamp())
         AND growth_link.channel IN ('seller_social','customer_referral','seller_referral','partner','offline_qr')
       FOR SHARE OF tenant, growth_link;

      IF resolved_tenant_id IS NULL THEN RETURN false; END IF;

      INSERT INTO public.rinovyx_storefront_attribution_proofs
        (proof_digest_hex, tenant_id, link_id, expires_at)
      VALUES
        (requested_proof_digest_hex, resolved_tenant_id, resolved_link_id,
         clock_timestamp() + interval '30 minutes')
      ON CONFLICT (proof_digest_hex) DO NOTHING;

      RETURN FOUND;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_issue_storefront_attribution_proof(text, varchar, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_issue_storefront_attribution_proof(text, varchar, text) TO infinyx_app;

    -- Seller-entered CRM campaign codes are assertions, not proof of referral arrival.
    CREATE OR REPLACE FUNCTION public.rinovyx_record_seller_campaign_acquisition(
      requested_tenant_id text,
      requested_customer_id uuid,
      requested_campaign_id uuid
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      RETURN false;
    END;
    $function$;
    REVOKE ALL ON FUNCTION public.rinovyx_record_seller_campaign_acquisition(text, uuid, uuid) FROM PUBLIC, infinyx_app;

    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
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
      requested_attribution_proof_digest text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      store_row record;
      item jsonb;
      product_row record;
      item_quantity integer;
      order_subtotal numeric := 0;
      order_identifier uuid := gen_random_uuid();
      customer_identifier uuid := gen_random_uuid();
      accepted_policy_version text;
      prior_intent record;
      attribution_row record;
    BEGIN
      IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
         OR buyer_name IS NULL
         OR buyer_name !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'
         OR (buyer_email IS NULL AND buyer_phone IS NULL)
         OR (buyer_email IS NOT NULL AND buyer_email !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
         OR (buyer_phone IS NOT NULL AND buyer_phone !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
         OR (buyer_notes IS NOT NULL AND buyer_notes !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]*$')
         OR request_idempotency_key IS NULL
         OR request_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
         OR request_digest IS NULL OR request_digest !~ '^[a-f0-9]{64}$'
         OR buyer_terms_version IS DISTINCT FROM 'storefront-direct-settlement-v1'
         OR contact_sharing_accepted IS DISTINCT FROM true
         OR (requested_attribution_proof_digest IS NOT NULL AND requested_attribution_proof_digest !~ '^[a-f0-9]{64}
        RAISE EXCEPTION 'Invalid encrypted direct-settlement order intent' USING ERRCODE = '22023';
      END IF;

      IF jsonb_typeof(requested_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Order intent items must be an array' USING ERRCODE = '22023';
      END IF;
      IF jsonb_array_length(requested_items) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Order intent item count is invalid' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(requested_items) AS requested(value)
         GROUP BY requested.value ->> 'productId'
        HAVING count(*) > 1
      ) THEN
        RAISE EXCEPTION 'Duplicate product in order intent' USING ERRCODE = '22023';
      END IF;

      SELECT t.id, t.currency_code, t.currency_minor_unit_exponent
        INTO store_row
        FROM public.tenants t
       WHERE t.storefront_slug = requested_slug
         AND t.storefront_status = 'published'
       FOR SHARE;
      IF NOT FOUND OR store_row.currency_code IS NULL
         OR store_row.currency_minor_unit_exponent IS NULL THEN
        RAISE EXCEPTION 'Published storefront is unavailable' USING ERRCODE = 'P0002';
      END IF;

      PERFORM pg_advisory_xact_lock(hashtextextended(
        store_row.id::text || ':' || request_idempotency_key, 0
      ));
      SELECT request_digest_hex, order_id::text
        INTO prior_intent
        FROM public.rinovyx_public_storefront_order_intents
       WHERE tenant_id = store_row.id
         AND idempotency_key = request_idempotency_key;
      IF FOUND THEN
        IF prior_intent.request_digest_hex IS DISTINCT FROM request_digest THEN
          RAISE EXCEPTION 'Idempotency key reused with different request' USING ERRCODE = '23505';
        END IF;
        RETURN jsonb_build_object('orderId', prior_intent.order_id, 'replayed', true);
      END IF;

      -- A proof is optional: invalid or absent evidence leaves provenance unknown.
      -- A valid proof is locked and consumed in this transaction; any later failure rolls it back.
      IF requested_attribution_proof_digest IS NOT NULL THEN
        SELECT proof.tenant_id, proof.link_id, growth_link.channel
          INTO attribution_row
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
         FOR UPDATE OF proof, growth_link;
        IF FOUND THEN
          UPDATE public.rinovyx_storefront_attribution_proofs
             SET consumed_at = clock_timestamp()
           WHERE proof_digest_hex = requested_attribution_proof_digest
             AND tenant_id = store_row.id
             AND consumed_at IS NULL;
          IF NOT FOUND THEN attribution_row := NULL; END IF;
        ELSE
          attribution_row := NULL;
        END IF;
      END IF;

      SELECT accepted.policy_version
        INTO accepted_policy_version
        FROM public.rinovyx_store_commission_policy_acceptances accepted
       WHERE accepted.tenant_id = store_row.id
         AND accepted.policy_version = 'pilot-2026-12-v3'
       ORDER BY accepted.accepted_at DESC
       LIMIT 1;
      IF accepted_policy_version IS NULL THEN
        RAISE EXCEPTION 'Store has not accepted the V1 direct-settlement seller terms'
          USING ERRCODE = '23514';
      END IF;

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items)
      LOOP
        IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'Order intent item must be an object' USING ERRCODE = '22023';
        END IF;
        IF (SELECT count(*) FROM jsonb_object_keys(item)) <> 2
           OR COALESCE(item ->> 'productId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           OR COALESCE(item ->> 'quantity', '') !~ '^[1-9][0-9]{0,3}$' THEN
          RAISE EXCEPTION 'Invalid order intent item fields' USING ERRCODE = '22023';
        END IF;
        item_quantity := (item ->> 'quantity')::integer;
        SELECT p.product_id, p.name, p.sku, p.price_minor_units,
               p.category_code, rate.rate_bps
          INTO product_row
          FROM public.products p
          JOIN public.rinovyx_commission_category_rates rate
            ON rate.policy_version = accepted_policy_version
           AND rate.category_code = p.category_code
         WHERE p.tenant_id = store_row.id
           AND p.product_id = (item ->> 'productId')::uuid
           AND p.archived_at IS NULL
           AND p.availability_status = 'active'
           AND (p.stock_quantity IS NULL OR p.stock_quantity >= item_quantity)
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product is unavailable' USING ERRCODE = 'P0002';
        END IF;
        order_subtotal := order_subtotal
          + product_row.price_minor_units::numeric * item_quantity::numeric;
      END LOOP;

      IF order_subtotal > 9223372036854775807 THEN
        RAISE EXCEPTION 'Order intent total exceeds supported amount' USING ERRCODE = '22003';
      END IF;

      PERFORM set_config('app.rinovyx_buyer_name_ciphertext', buyer_name, true);
      PERFORM set_config('app.rinovyx_buyer_email_ciphertext', COALESCE(buyer_email, ''), true);
      PERFORM set_config('app.rinovyx_buyer_phone_ciphertext', COALESCE(buyer_phone, ''), true);
      PERFORM set_config('app.rinovyx_buyer_notes_ciphertext', COALESCE(buyer_notes, ''), true);
      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', 'خریدار خصوصی',
         NULL, NULL, 'website', NULL);
      PERFORM set_config('app.rinovyx_buyer_name_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_email_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_phone_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_notes_ciphertext', '', true);

      IF attribution_row.link_id IS NOT NULL THEN
        UPDATE public.customers
           SET acquisition_class = 'seller_owned_channel',
               acquisition_channel = CASE attribution_row.channel
                 WHEN 'customer_referral' THEN 'referral'
                 WHEN 'seller_referral' THEN 'referral'
                 WHEN 'offline_qr' THEN 'offline'
                 ELSE 'other'
               END,
               acquisition_evidence_id = attribution_row.link_id,
               acquisition_recorded_at = clock_timestamp(),
               acquisition_actor = 'seller',
               updated_at = clock_timestamp()
         WHERE tenant_id = store_row.id
           AND customer_id = customer_identifier;
      END IF;

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes, buyer_terms_version, buyer_terms_accepted_at,
         buyer_contact_shared_at)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes,
         buyer_terms_version, clock_timestamp(), clock_timestamp());

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items)
      LOOP
        item_quantity := (item ->> 'quantity')::integer;
        SELECT p.product_id, p.name, p.sku, p.price_minor_units,
               p.category_code, rate.rate_bps
          INTO product_row
          FROM public.products p
          JOIN public.rinovyx_commission_category_rates rate
            ON rate.policy_version = accepted_policy_version
           AND rate.category_code = p.category_code
         WHERE p.tenant_id = store_row.id
           AND p.product_id = (item ->> 'productId')::uuid
           AND p.archived_at IS NULL
           AND p.availability_status = 'active'
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product became unavailable' USING ERRCODE = 'P0002';
        END IF;
        INSERT INTO public.order_items
          (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
           sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
           currency_code, currency_minor_unit_exponent, category_code,
           commission_rate_bps, commission_policy_version)
        VALUES
          (gen_random_uuid(), store_row.id, order_identifier, product_row.product_id,
           product_row.name, product_row.sku, item_quantity,
           product_row.price_minor_units,
           product_row.price_minor_units * item_quantity,
           store_row.currency_code, store_row.currency_minor_unit_exponent,
           product_row.category_code, product_row.rate_bps, accepted_policy_version);
      END LOOP;

      IF attribution_row.link_id IS NOT NULL THEN
        UPDATE public.rinovyx_storefront_attribution_proofs
           SET consumed_order_id = order_identifier
         WHERE proof_digest_hex = requested_attribution_proof_digest
           AND tenant_id = store_row.id
           AND consumed_at IS NOT NULL
           AND consumed_order_id IS NULL;
      END IF;

      INSERT INTO public.rinovyx_public_storefront_order_intents
        (tenant_id, idempotency_key, request_digest_hex, order_id)
      VALUES (store_row.id, request_idempotency_key, request_digest, order_identifier);

      RETURN jsonb_build_object('orderId', order_identifier, 'replayed', false);
    END;
    $function$;
) THEN
        RAISE EXCEPTION 'Invalid encrypted direct-settlement order intent' USING ERRCODE = '22023';
      END IF;

      IF jsonb_typeof(requested_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Order intent items must be an array' USING ERRCODE = '22023';
      END IF;
      IF jsonb_array_length(requested_items) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Order intent item count is invalid' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(requested_items) AS requested(value)
         GROUP BY requested.value ->> 'productId'
        HAVING count(*) > 1
      ) THEN
        RAISE EXCEPTION 'Duplicate product in order intent' USING ERRCODE = '22023';
      END IF;

      SELECT t.id, t.currency_code, t.currency_minor_unit_exponent
        INTO store_row
        FROM public.tenants t
       WHERE t.storefront_slug = requested_slug
         AND t.storefront_status = 'published'
       FOR SHARE;
      IF NOT FOUND OR store_row.currency_code IS NULL
         OR store_row.currency_minor_unit_exponent IS NULL THEN
        RAISE EXCEPTION 'Published storefront is unavailable' USING ERRCODE = 'P0002';
      END IF;

      PERFORM pg_advisory_xact_lock(hashtextextended(
        store_row.id::text || ':' || request_idempotency_key, 0
      ));
      SELECT request_digest_hex, order_id::text
        INTO prior_intent
        FROM public.rinovyx_public_storefront_order_intents
       WHERE tenant_id = store_row.id
         AND idempotency_key = request_idempotency_key;
      IF FOUND THEN
        IF prior_intent.request_digest_hex IS DISTINCT FROM request_digest THEN
          RAISE EXCEPTION 'Idempotency key reused with different request' USING ERRCODE = '23505';
        END IF;
        RETURN jsonb_build_object('orderId', prior_intent.order_id, 'replayed', true);
      END IF;

      SELECT accepted.policy_version
        INTO accepted_policy_version
        FROM public.rinovyx_store_commission_policy_acceptances accepted
       WHERE accepted.tenant_id = store_row.id
         AND accepted.policy_version = 'pilot-2026-12-v3'
       ORDER BY accepted.accepted_at DESC
       LIMIT 1;
      IF accepted_policy_version IS NULL THEN
        RAISE EXCEPTION 'Store has not accepted the V1 direct-settlement seller terms'
          USING ERRCODE = '23514';
      END IF;

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items)
      LOOP
        IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'Order intent item must be an object' USING ERRCODE = '22023';
        END IF;
        IF (SELECT count(*) FROM jsonb_object_keys(item)) <> 2
           OR COALESCE(item ->> 'productId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           OR COALESCE(item ->> 'quantity', '') !~ '^[1-9][0-9]{0,3}$' THEN
          RAISE EXCEPTION 'Invalid order intent item fields' USING ERRCODE = '22023';
        END IF;
        item_quantity := (item ->> 'quantity')::integer;
        SELECT p.product_id, p.name, p.sku, p.price_minor_units,
               p.category_code, rate.rate_bps
          INTO product_row
          FROM public.products p
          JOIN public.rinovyx_commission_category_rates rate
            ON rate.policy_version = accepted_policy_version
           AND rate.category_code = p.category_code
         WHERE p.tenant_id = store_row.id
           AND p.product_id = (item ->> 'productId')::uuid
           AND p.archived_at IS NULL
           AND p.availability_status = 'active'
           AND (p.stock_quantity IS NULL OR p.stock_quantity >= item_quantity)
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product is unavailable' USING ERRCODE = 'P0002';
        END IF;
        order_subtotal := order_subtotal
          + product_row.price_minor_units::numeric * item_quantity::numeric;
      END LOOP;

      IF order_subtotal > 9223372036854775807 THEN
        RAISE EXCEPTION 'Order intent total exceeds supported amount' USING ERRCODE = '22003';
      END IF;

      PERFORM set_config('app.rinovyx_buyer_name_ciphertext', buyer_name, true);
      PERFORM set_config('app.rinovyx_buyer_email_ciphertext', COALESCE(buyer_email, ''), true);
      PERFORM set_config('app.rinovyx_buyer_phone_ciphertext', COALESCE(buyer_phone, ''), true);
      PERFORM set_config('app.rinovyx_buyer_notes_ciphertext', COALESCE(buyer_notes, ''), true);
      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', 'خریدار خصوصی',
         NULL, NULL, 'website', NULL);
      PERFORM set_config('app.rinovyx_buyer_name_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_email_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_phone_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_notes_ciphertext', '', true);

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes, buyer_terms_version, buyer_terms_accepted_at,
         buyer_contact_shared_at)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes,
         buyer_terms_version, clock_timestamp(), clock_timestamp());

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items)
      LOOP
        item_quantity := (item ->> 'quantity')::integer;
        SELECT p.product_id, p.name, p.sku, p.price_minor_units,
               p.category_code, rate.rate_bps
          INTO product_row
          FROM public.products p
          JOIN public.rinovyx_commission_category_rates rate
            ON rate.policy_version = accepted_policy_version
           AND rate.category_code = p.category_code
         WHERE p.tenant_id = store_row.id
           AND p.product_id = (item ->> 'productId')::uuid
           AND p.archived_at IS NULL
           AND p.availability_status = 'active'
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product became unavailable' USING ERRCODE = 'P0002';
        END IF;
        INSERT INTO public.order_items
          (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
           sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
           currency_code, currency_minor_unit_exponent, category_code,
           commission_rate_bps, commission_policy_version)
        VALUES
          (gen_random_uuid(), store_row.id, order_identifier, product_row.product_id,
           product_row.name, product_row.sku, item_quantity,
           product_row.price_minor_units,
           product_row.price_minor_units * item_quantity,
           store_row.currency_code, store_row.currency_minor_unit_exponent,
           product_row.category_code, product_row.rate_bps, accepted_policy_version);
      END LOOP;

      INSERT INTO public.rinovyx_public_storefront_order_intents
        (tenant_id, idempotency_key, request_digest_hex, order_id)
      VALUES (store_row.id, request_idempotency_key, request_digest, order_identifier);

      RETURN jsonb_build_object('orderId', order_identifier, 'replayed', false);
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 084 is forward-only to preserve consumed referral attribution evidence and immutable order provenance.');
};
