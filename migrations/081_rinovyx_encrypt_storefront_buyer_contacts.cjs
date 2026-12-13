exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    DO $block$
    BEGIN
      IF EXISTS (SELECT 1 FROM public.rinovyx_private_buyer_contacts) THEN
        RAISE EXCEPTION 'Cannot enable buyer-contact encryption while legacy plaintext contact rows exist; migrate them through an approved offline key-controlled procedure first.';
      END IF;
    END;
    $block$;

    ALTER TABLE public.rinovyx_private_buyer_contacts
      ADD COLUMN buyer_name_ciphertext text NOT NULL,
      ADD COLUMN buyer_email_ciphertext text,
      ADD COLUMN buyer_phone_ciphertext text,
      ADD COLUMN buyer_notes_ciphertext text,
      ADD CONSTRAINT rinovyx_buyer_contact_plaintext_scrubbed CHECK (
        buyer_name = 'خریدار خصوصی'
        AND buyer_email IS NULL
        AND buyer_phone IS NULL
        AND buyer_notes IS NULL
      ),
      ADD CONSTRAINT rinovyx_buyer_contact_name_ciphertext_shape CHECK (
        buyer_name_ciphertext ~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*$'
      ),
      ADD CONSTRAINT rinovyx_buyer_contact_email_ciphertext_shape CHECK (
        buyer_email_ciphertext IS NULL OR buyer_email_ciphertext ~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*$'
      ),
      ADD CONSTRAINT rinovyx_buyer_contact_phone_ciphertext_shape CHECK (
        buyer_phone_ciphertext IS NULL OR buyer_phone_ciphertext ~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*$'
      ),
      ADD CONSTRAINT rinovyx_buyer_contact_notes_ciphertext_shape CHECK (
        buyer_notes_ciphertext IS NULL OR buyer_notes_ciphertext ~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*$'
      ),
      ADD CONSTRAINT rinovyx_buyer_contact_encrypted_reachability CHECK (
        buyer_email_ciphertext IS NOT NULL OR buyer_phone_ciphertext IS NOT NULL
      );

    CREATE OR REPLACE FUNCTION public.rinovyx_capture_private_website_buyer()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      encrypted_name text;
      encrypted_email text;
      encrypted_phone text;
      encrypted_notes text;
    BEGIN
      IF NEW.source = 'website' THEN
        encrypted_name := NULLIF(current_setting('app.rinovyx_buyer_name_ciphertext', true), '');
        encrypted_email := NULLIF(current_setting('app.rinovyx_buyer_email_ciphertext', true), '');
        encrypted_phone := NULLIF(current_setting('app.rinovyx_buyer_phone_ciphertext', true), '');
        encrypted_notes := NULLIF(current_setting('app.rinovyx_buyer_notes_ciphertext', true), '');
        IF encrypted_name IS NULL
           OR encrypted_name !~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*$'
           OR (encrypted_email IS NOT NULL AND encrypted_email !~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*$')
           OR (encrypted_phone IS NOT NULL AND encrypted_phone !~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*$')
           OR (encrypted_notes IS NOT NULL AND encrypted_notes !~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*$')
           OR (encrypted_email IS NULL AND encrypted_phone IS NULL) THEN
          RAISE EXCEPTION 'Encrypted buyer contact envelope is missing or invalid' USING ERRCODE = '22023';
        END IF;

        INSERT INTO public.rinovyx_private_buyer_contacts
          (customer_id, tenant_id, buyer_name, buyer_email, buyer_phone, buyer_notes,
           buyer_name_ciphertext, buyer_email_ciphertext, buyer_phone_ciphertext, buyer_notes_ciphertext)
        VALUES
          (NEW.customer_id, NEW.tenant_id, 'خریدار خصوصی', NULL, NULL, NULL,
           encrypted_name, encrypted_email, encrypted_phone, encrypted_notes)
        ON CONFLICT (customer_id) DO NOTHING;

        UPDATE public.customers
           SET name = 'خریدار خصوصی',
               email = NULL,
               phone = NULL,
               notes = NULL,
               updated_at = clock_timestamp()
         WHERE customer_id = NEW.customer_id
           AND tenant_id = NEW.tenant_id;
      END IF;
      RETURN NULL;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_capture_private_website_buyer() FROM PUBLIC;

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
      IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]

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
         OR buyer_name IS NULL
         OR buyer_name !~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*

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
         OR (buyer_email IS NULL AND buyer_phone IS NULL)
         OR (buyer_email IS NOT NULL AND buyer_email !~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*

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
    $function$;)
         OR (buyer_phone IS NOT NULL AND buyer_phone !~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*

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
    $function$;)
         OR (buyer_notes IS NOT NULL AND buyer_notes !~ '^v1\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]*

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
    $function$;)
         OR request_idempotency_key IS NULL
         OR request_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}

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
         OR request_digest IS NULL OR request_digest !~ '^[a-f0-9]{64}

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
         OR buyer_terms_version IS DISTINCT FROM 'storefront-direct-settlement-v1'
         OR contact_sharing_accepted IS DISTINCT FROM true THEN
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
    ) FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) TO infinyx_app;

    CREATE FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(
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
         AND orders.buyer_contact_shared_at IS NOT NULL;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      SELECT buyer_name_ciphertext, buyer_email_ciphertext,
             buyer_phone_ciphertext, buyer_notes_ciphertext
        INTO contact_row
        FROM public.rinovyx_private_buyer_contacts
       WHERE tenant_id = requested_tenant_id
         AND customer_id = customer_identifier;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      RETURN jsonb_build_object(
        'name', contact_row.buyer_name_ciphertext,
        'email', contact_row.buyer_email_ciphertext,
        'phone', contact_row.buyer_phone_ciphertext,
        'notes', contact_row.buyer_notes_ciphertext
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) TO infinyx_app;

    COMMENT ON TABLE public.rinovyx_private_buyer_contacts
      IS 'Storefront buyer contacts are stored only as AES-256-GCM ciphertext; plaintext columns are fixed redaction placeholders.';

    COMMENT ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) IS 'V1 direct-settlement order intent; buyer contact fields are authenticated encrypted envelopes and are never stored as plaintext.';

    COMMENT ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid)
      IS 'Seller-authorized application path returns encrypted contact envelopes only after explicit buyer contact-sharing consent.';
  `);
};

exports.down = () => {
  throw new Error('Migration 081 is forward-only because it establishes encryption-at-rest for buyer contact data.');
};
