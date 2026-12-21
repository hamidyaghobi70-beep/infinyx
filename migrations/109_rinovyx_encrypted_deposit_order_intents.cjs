exports.shorthands = undefined;

/**
 * Adds the deposit-based public storefront order-intent path.
 * The function creates a draft order and immutable deposit snapshots only.
 * It does not record payment, confirm the order, notify the seller, or
 * expose seller contact details.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.orders
      DROP CONSTRAINT IF EXISTS orders_storefront_buyer_terms_pair,
      DROP CONSTRAINT IF EXISTS orders_storefront_contact_consent_pair,
      DROP CONSTRAINT IF EXISTS orders_shipping_details_consent_pair;

    ALTER TABLE public.orders
      ADD CONSTRAINT orders_storefront_buyer_terms_pair CHECK (
        (buyer_terms_version IS NULL AND buyer_terms_accepted_at IS NULL)
        OR (
          buyer_terms_version IN (
            'storefront-buyer-terms-v1',
            'storefront-direct-settlement-v1',
            'storefront-deposit-v1'
          )
          AND buyer_terms_accepted_at IS NOT NULL
        )
      ),
      ADD CONSTRAINT orders_storefront_contact_consent_pair CHECK (
        (buyer_terms_version = 'storefront-direct-settlement-v1'
          AND buyer_contact_shared_at IS NOT NULL)
        OR buyer_terms_version = 'storefront-deposit-v1'
        OR (buyer_terms_version IS DISTINCT FROM 'storefront-direct-settlement-v1'
          AND buyer_terms_version IS DISTINCT FROM 'storefront-deposit-v1'
          AND buyer_contact_shared_at IS NULL)
      ),
      ADD CONSTRAINT orders_shipping_details_consent_pair CHECK (
        buyer_shipping_details_shared_at IS NULL OR (
          order_origin = 'storefront'
          AND buyer_terms_version IN ('storefront-direct-settlement-v1', 'storefront-deposit-v1')
          AND buyer_terms_accepted_at IS NOT NULL
        )
      );

    CREATE FUNCTION public.rinovyx_calculate_deposit_minor_units(
      requested_price_minor_units bigint,
      requested_rate_bps integer
    )
    RETURNS bigint
    LANGUAGE plpgsql
    IMMUTABLE
    STRICT
    SET search_path = pg_catalog
    AS $function$
    BEGIN
      IF requested_price_minor_units <= 0 OR requested_rate_bps NOT BETWEEN 1 AND 9999 THEN
        RAISE EXCEPTION 'Invalid deposit calculation inputs' USING ERRCODE = '22023';
      END IF;
      RETURN floor(
        (requested_price_minor_units::numeric * requested_rate_bps::numeric + 5000) / 10000
      )::bigint;
    END;
    $function$;
    REVOKE ALL ON FUNCTION public.rinovyx_calculate_deposit_minor_units(bigint, integer)
      FROM PUBLIC, infinyx_app;

    CREATE FUNCTION public.rinovyx_submit_encrypted_deposit_order_intent(
      requested_slug text,
      buyer_name text,
      buyer_email text,
      buyer_phone text,
      buyer_notes text,
      buyer_address text,
      buyer_postal_code text,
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
      order_deposit numeric := 0;
      line_total_numeric numeric;
      line_deposit_minor_units bigint;
      cumulative_order_subtotal numeric := 0;
      cumulative_deposit_minor_units bigint := 0;
      allocated_deposit_minor_units bigint := 0;
      order_item_identifier uuid;
      snapshot_identifier uuid := gen_random_uuid();
      seller_acceptance record;
      prior_snapshot record;
      deposit_lines jsonb;
      order_identifier uuid := gen_random_uuid();
      customer_identifier uuid := gen_random_uuid();
      accepted_policy_version text;
      prior_intent record;
    BEGIN
      IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
         OR buyer_name IS NULL
         OR buyer_name !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'
         OR (buyer_email IS NULL AND buyer_phone IS NULL)
         OR (buyer_email IS NOT NULL AND buyer_email !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
         OR (buyer_phone IS NOT NULL AND buyer_phone !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
         OR (buyer_notes IS NOT NULL AND buyer_notes !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]*$')
         OR buyer_address IS NULL
         OR buyer_address !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'
         OR (buyer_postal_code IS NOT NULL AND
             buyer_postal_code !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
         OR requested_attribution_proof_digest IS NULL
         OR requested_attribution_proof_digest !~ '^[a-f0-9]{64}$'
         OR request_idempotency_key IS NULL
         OR request_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
         OR request_digest IS NULL OR request_digest !~ '^[a-f0-9]{64}$'
         OR buyer_terms_version IS DISTINCT FROM 'storefront-deposit-v1'
         OR contact_sharing_accepted IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Invalid encrypted deposit order intent' USING ERRCODE = '22023';
      END IF;

      IF jsonb_typeof(requested_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Order intent items must be an array' USING ERRCODE = '22023';
      END IF;
      IF jsonb_array_length(requested_items) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Order intent item count is invalid' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(requested_items) AS requested(value)
         GROUP BY (requested.value ->> 'productId')::uuid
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

      PERFORM set_config('app.tenant_id', store_row.id, true);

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
        SELECT * INTO prior_snapshot
          FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = store_row.id AND order_id = prior_intent.order_id::uuid;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Idempotent deposit order snapshot is missing' USING ERRCODE = '23514';
        END IF;
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'productId', oi.product_id,
          'productName', oi.product_name_snapshot,
          'quantity', oi.quantity,
          'lineTotalMinorUnits', item_snapshot.line_total_minor_units,
          'rateBps', item_snapshot.rate_bps,
          'depositMinorUnits', item_snapshot.deposit_minor_units,
          'sellerRemainingMinorUnits', item_snapshot.seller_remaining_minor_units
        ) ORDER BY oi.order_item_id), '[]'::jsonb)
          INTO deposit_lines
          FROM public.rinovyx_deposit_order_item_snapshots item_snapshot
          JOIN public.order_items oi
            ON oi.order_item_id = item_snapshot.order_item_id
         WHERE item_snapshot.tenant_id = store_row.id
           AND item_snapshot.order_id = prior_intent.order_id::uuid;
        RETURN jsonb_build_object(
          'orderId', prior_intent.order_id,
          'replayed', true,
          'productTotalMinorUnits', prior_snapshot.product_total_minor_units,
          'depositMinorUnits', prior_snapshot.deposit_minor_units,
          'sellerRemainingMinorUnits', prior_snapshot.seller_remaining_minor_units,
          'currencyCode', prior_snapshot.currency_code,
          'currencyMinorUnitExponent', prior_snapshot.currency_minor_unit_exponent,
          'ratePolicyVersion', prior_snapshot.commission_policy_version,
          'depositLines', deposit_lines
        );
      END IF;

      SELECT acceptance.acceptance_id, acceptance.accepted_rate_policy_version
        INTO seller_acceptance
        FROM public.rinovyx_store_deposit_terms_acceptances acceptance
       WHERE acceptance.tenant_id = store_row.id
         AND acceptance.contract_version = (
           SELECT version.contract_version
             FROM public.rinovyx_deposit_contract_versions version
            WHERE version.active_from <= clock_timestamp()
            ORDER BY version.active_from DESC
            LIMIT 1
         )
         AND acceptance.accepted_at <= clock_timestamp()
         AND EXISTS (
           SELECT 1 FROM public.tenant_memberships membership
            WHERE membership.tenant_id = acceptance.tenant_id
              AND membership.internal_user_id = acceptance.accepted_by_user_id
              AND membership.status = 'active'
              AND membership.role IN ('owner', 'admin')
         )
       ORDER BY acceptance.accepted_at DESC
       LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Store has not accepted the currently published V1 deposit seller terms'
          USING ERRCODE = '23514';
      END IF;
      accepted_policy_version := seller_acceptance.accepted_rate_policy_version;

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items) ORDER BY (value ->> 'productId')::uuid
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
        line_total_numeric := product_row.price_minor_units::numeric * item_quantity::numeric;
        IF product_row.rate_bps <> 700 THEN
          RAISE EXCEPTION 'V1 storefront orders require the unified 7 percent rate' USING ERRCODE = '23514';
        END IF;
        order_subtotal := order_subtotal + line_total_numeric;
        IF order_subtotal > 9223372036854775807 THEN
          RAISE EXCEPTION 'Deposit order subtotal exceeds supported bounds' USING ERRCODE = '22003';
        END IF;
      END LOOP;

      IF order_subtotal > 9223372036854775807 THEN
        RAISE EXCEPTION 'Deposit order subtotal exceeds supported bounds' USING ERRCODE = '22003';
      END IF;
      order_deposit := public.rinovyx_calculate_deposit_minor_units(order_subtotal::bigint, 700);

      IF order_subtotal > 9223372036854775807
         OR order_deposit > 9223372036854775807
         OR order_deposit < 1
         OR order_deposit >= order_subtotal THEN
        RAISE EXCEPTION 'Deposit order totals exceed supported amounts or leave no seller remainder' USING ERRCODE = '22003';
      END IF;

      PERFORM set_config('app.rinovyx_buyer_name_ciphertext', buyer_name, true);
      PERFORM set_config('app.rinovyx_buyer_email_ciphertext', COALESCE(buyer_email, ''), true);
      PERFORM set_config('app.rinovyx_buyer_phone_ciphertext', COALESCE(buyer_phone, ''), true);
      PERFORM set_config('app.rinovyx_buyer_notes_ciphertext', COALESCE(buyer_notes, ''), true);
      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', buyer_address, true);
      PERFORM set_config('app.rinovyx_buyer_postal_code_ciphertext', COALESCE(buyer_postal_code, ''), true);
      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', 'خریدار خصوصی',
         NULL, NULL, 'website', NULL);
      PERFORM set_config('app.rinovyx_buyer_name_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_email_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_phone_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_notes_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_postal_code_ciphertext', '', true);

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

      INSERT INTO public.rinovyx_deposit_order_snapshots
        (snapshot_id, tenant_id, order_id, currency_code,
         currency_minor_unit_exponent, product_total_minor_units,
         deposit_minor_units, seller_remaining_minor_units,
         commission_policy_version, seller_deposit_terms_acceptance_id,
         calculation_version)
      VALUES
        (snapshot_identifier, store_row.id, order_identifier,
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_deposit::bigint,
         (order_subtotal - order_deposit)::bigint,
         accepted_policy_version, seller_acceptance.acceptance_id,
         'basis-points-half-up-v1');

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items) ORDER BY (value ->> 'productId')::uuid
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
           AND (p.stock_quantity IS NULL OR p.stock_quantity >= item_quantity)
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product became unavailable' USING ERRCODE = 'P0002';
        END IF;

        line_total_numeric := product_row.price_minor_units::numeric * item_quantity::numeric;
        IF product_row.rate_bps <> 700 THEN
          RAISE EXCEPTION 'V1 storefront orders require the unified 7 percent rate' USING ERRCODE = '23514';
        END IF;
        cumulative_order_subtotal := cumulative_order_subtotal + line_total_numeric;
        cumulative_deposit_minor_units := floor((cumulative_order_subtotal * 700 + 5000) / 10000)::bigint;
        line_deposit_minor_units := cumulative_deposit_minor_units - allocated_deposit_minor_units;
        allocated_deposit_minor_units := cumulative_deposit_minor_units;
        IF line_deposit_minor_units < 0 OR line_deposit_minor_units::numeric >= line_total_numeric THEN
          RAISE EXCEPTION 'Allocated line deposit is outside supported bounds' USING ERRCODE = '22003';
        END IF;
        order_item_identifier := gen_random_uuid();

        INSERT INTO public.order_items
          (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
           sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
           currency_code, currency_minor_unit_exponent, category_code,
           commission_rate_bps, commission_policy_version)
        VALUES
          (order_item_identifier, store_row.id, order_identifier, product_row.product_id,
           product_row.name, product_row.sku, item_quantity,
           product_row.price_minor_units, line_total_numeric::bigint,
           store_row.currency_code, store_row.currency_minor_unit_exponent,
           product_row.category_code, product_row.rate_bps, accepted_policy_version);

        INSERT INTO public.rinovyx_deposit_order_item_snapshots
          (item_snapshot_id, tenant_id, order_id, snapshot_id, order_item_id,
           category_code, rate_bps, line_total_minor_units,
           deposit_minor_units, seller_remaining_minor_units)
        VALUES
          (gen_random_uuid(), store_row.id, order_identifier, snapshot_identifier,
           order_item_identifier, product_row.category_code, product_row.rate_bps,
           line_total_numeric::bigint, line_deposit_minor_units,
           (line_total_numeric - line_deposit_minor_units)::bigint);
      END LOOP;

      INSERT INTO public.rinovyx_public_storefront_order_intents
        (tenant_id, idempotency_key, request_digest_hex, order_id)
      VALUES (store_row.id, request_idempotency_key, request_digest, order_identifier);

      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'productId', oi.product_id,
        'productName', oi.product_name_snapshot,
        'quantity', oi.quantity,
        'lineTotalMinorUnits', item_snapshot.line_total_minor_units,
        'rateBps', item_snapshot.rate_bps,
        'depositMinorUnits', item_snapshot.deposit_minor_units,
        'sellerRemainingMinorUnits', item_snapshot.seller_remaining_minor_units
      ) ORDER BY oi.order_item_id), '[]'::jsonb)
        INTO deposit_lines
        FROM public.rinovyx_deposit_order_item_snapshots item_snapshot
        JOIN public.order_items oi
          ON oi.order_item_id = item_snapshot.order_item_id
       WHERE item_snapshot.tenant_id = store_row.id
         AND item_snapshot.order_id = order_identifier;

      RETURN jsonb_build_object(
        'orderId', order_identifier,
        'replayed', false,
        'productTotalMinorUnits', order_subtotal::bigint,
        'depositMinorUnits', order_deposit::bigint,
        'sellerRemainingMinorUnits', (order_subtotal - order_deposit)::bigint,
        'currencyCode', store_row.currency_code,
        'currencyMinorUnitExponent', store_row.currency_minor_unit_exponent,
        'ratePolicyVersion', accepted_policy_version,
        'depositLines', deposit_lines
      );
    END;
    $function$;
    REVOKE ALL ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC, infinyx_app;


    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_deposit_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_deposit_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) TO infinyx_app;

    COMMENT ON FUNCTION public.rinovyx_submit_encrypted_deposit_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) IS 'Creates a draft storefront order and immutable RINOVYX deposit snapshots; payment verification and seller notification are separate gates.';
  `);
};

exports.down = () => {
  throw new Error('Migration 109 is forward-only to preserve immutable deposit order evidence.');
};
