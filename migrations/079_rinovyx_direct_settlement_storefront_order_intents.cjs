exports.shorthands = undefined;

/**
 * V1 public storefront order intent capture.
 *
 * This is a seller-directed, non-payment request. It creates a draft seller
 * order only after explicit direct-settlement and contact-sharing consent.
 * It never creates buyer payment evidence, receipt tokens, platform funds,
 * or a checkout/payment session.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.orders
      DROP CONSTRAINT IF EXISTS orders_storefront_buyer_terms_pair;

    ALTER TABLE public.orders
      ADD COLUMN IF NOT EXISTS buyer_contact_shared_at timestamptz,
      ADD CONSTRAINT orders_storefront_buyer_terms_pair CHECK (
        (buyer_terms_version IS NULL AND buyer_terms_accepted_at IS NULL)
        OR (
          buyer_terms_version IN ('storefront-buyer-terms-v1', 'storefront-direct-settlement-v1')
          AND buyer_terms_accepted_at IS NOT NULL
        )
      ),
      ADD CONSTRAINT orders_storefront_contact_consent_pair CHECK (
        (buyer_terms_version = 'storefront-direct-settlement-v1'
          AND buyer_contact_shared_at IS NOT NULL)
        OR (buyer_terms_version IS DISTINCT FROM 'storefront-direct-settlement-v1'
          AND buyer_contact_shared_at IS NULL)
      );

    CREATE TABLE public.rinovyx_public_storefront_order_intents (
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      idempotency_key varchar(128) NOT NULL,
      request_digest_hex varchar(64) NOT NULL
        CHECK (request_digest_hex ~ '^[a-f0-9]{64}$'),
      order_id uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_public_storefront_order_intents_pk
        PRIMARY KEY (tenant_id, idempotency_key),
      CONSTRAINT rinovyx_public_storefront_order_intents_order_uq
        UNIQUE (tenant_id, order_id),
      CONSTRAINT rinovyx_public_storefront_order_intents_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT
    );

    ALTER TABLE public.rinovyx_public_storefront_order_intents ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_public_storefront_order_intents FORCE ROW LEVEL SECURITY;

    CREATE POLICY rinovyx_public_storefront_order_intents_tenant_read
      ON public.rinovyx_public_storefront_order_intents
      FOR SELECT USING (
        tenant_id::text = NULLIF(current_setting('app.tenant_id', true), '')
      );

    REVOKE ALL ON public.rinovyx_public_storefront_order_intents FROM PUBLIC;

    CREATE FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      requested_slug text,
      buyer_name text,
      buyer_email text,
      buyer_phone text,
      buyer_notes text,
      requested_items jsonb,
      request_idempotency_key text,
      request_digest text,
      buyer_terms_version text,
      contact_sharing_accepted boolean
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
    BEGIN
      IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
         OR buyer_name IS NULL OR buyer_name <> btrim(buyer_name)
         OR length(buyer_name) NOT BETWEEN 1 AND 160
         OR (buyer_email IS NULL AND buyer_phone IS NULL)
         OR (buyer_email IS NOT NULL AND (
           buyer_email <> btrim(buyer_email)
           OR length(buyer_email) NOT BETWEEN 3 AND 254
           OR buyer_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
         ))
         OR (buyer_phone IS NOT NULL AND (
           buyer_phone <> btrim(buyer_phone)
           OR length(buyer_phone) NOT BETWEEN 7 AND 32
           OR buyer_phone !~ '^[+0-9() .-]+$'
         ))
         OR (buyer_notes IS NOT NULL AND length(buyer_notes) > 1000)
         OR request_idempotency_key IS NULL
         OR request_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
         OR request_digest IS NULL OR request_digest !~ '^[a-f0-9]{64}$'
         OR buyer_terms_version IS DISTINCT FROM 'storefront-direct-settlement-v1'
         OR contact_sharing_accepted IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Invalid direct-settlement order intent' USING ERRCODE = '22023';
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
           OR COALESCE(item ->> 'productId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}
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

      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', buyer_name,
         buyer_email, buyer_phone, 'website', buyer_notes);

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

    REVOKE ALL ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) TO PUBLIC;

    COMMENT ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) IS 'V1 non-payment seller-directed order intent. Buyer pays seller directly outside RINOVYX. Requires explicit contact-sharing and direct-settlement terms consent. No buyer receipt, payment processing or platform funds.';
  `);
};

exports.down = () => {
  throw new Error('Migration 079 is forward-only because order intent and consent records are retained as audit evidence.');
};

           OR COALESCE(item ->> 'quantity', '') !~ '^[1-9][0-9]{0,3}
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

      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', buyer_name,
         buyer_email, buyer_phone, 'website', buyer_notes);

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

    REVOKE ALL ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) TO PUBLIC;

    COMMENT ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) IS 'V1 non-payment seller-directed order intent. Buyer pays seller directly outside RINOVYX. Requires explicit contact-sharing and direct-settlement terms consent. No buyer receipt, payment processing or platform funds.';
  `);
};

exports.down = () => {
  throw new Error('Migration 079 is forward-only because order intent and consent records are retained as audit evidence.');
};
 THEN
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

      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', buyer_name,
         buyer_email, buyer_phone, 'website', buyer_notes);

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

    REVOKE ALL ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) TO PUBLIC;

    COMMENT ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) IS 'V1 non-payment seller-directed order intent. Buyer pays seller directly outside RINOVYX. Requires explicit contact-sharing and direct-settlement terms consent. No buyer receipt, payment processing or platform funds.';
  `);
};

exports.down = () => {
  throw new Error('Migration 079 is forward-only because order intent and consent records are retained as audit evidence.');
};
