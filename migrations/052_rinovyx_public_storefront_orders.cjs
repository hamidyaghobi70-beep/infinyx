exports.shorthands = undefined;

/**
 * Public storefront order requests. Orders remain drafts for seller review;
 * no payment is collected and no commission is assessed by this migration.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_submit_public_storefront_order(
      requested_slug text,
      buyer_name text,
      buyer_email text,
      buyer_phone text,
      buyer_notes text,
      requested_items jsonb,
      confirmation_token_hash_hex text
    )
    RETURNS uuid
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      store_row record;
      accepted_policy_version text;
      item jsonb;
      product_row record;
      item_quantity integer;
      order_subtotal numeric := 0;
      order_identifier uuid := gen_random_uuid();
      customer_identifier uuid := gen_random_uuid();
    BEGIN
      IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
         OR buyer_name IS NULL OR buyer_name <> btrim(buyer_name)
         OR length(buyer_name) NOT BETWEEN 1 AND 160
         OR (buyer_email IS NULL AND buyer_phone IS NULL)
         OR (buyer_email IS NOT NULL AND (buyer_email <> btrim(buyer_email)
             OR length(buyer_email) NOT BETWEEN 3 AND 254
             OR buyer_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'))
         OR (buyer_phone IS NOT NULL AND (buyer_phone <> btrim(buyer_phone)
             OR length(buyer_phone) NOT BETWEEN 1 AND 32))
         OR (buyer_notes IS NOT NULL AND length(buyer_notes) > 1000)
         OR confirmation_token_hash_hex IS NULL
         OR confirmation_token_hash_hex !~ '^[a-f0-9]{64}
        RAISE EXCEPTION 'Invalid public storefront order request' USING ERRCODE = '22023';
      END IF;
      IF jsonb_typeof(requested_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Public storefront order items must be an array' USING ERRCODE = '22023';
      END IF;
      IF jsonb_array_length(requested_items) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Public storefront order item count is invalid' USING ERRCODE = '22023';
      END IF;

      IF EXISTS (
        SELECT 1
          FROM jsonb_array_elements(requested_items) AS requested(value)
         GROUP BY requested.value ->> 'productId'
        HAVING count(*) > 1
      ) THEN
        RAISE EXCEPTION 'Duplicate product in public storefront order' USING ERRCODE = '22023';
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

      SELECT accepted.policy_version
        INTO accepted_policy_version
        FROM public.rinovyx_store_commission_policy_acceptances accepted
       WHERE accepted.tenant_id = store_row.id
       ORDER BY accepted.accepted_at DESC
       LIMIT 1;
      IF accepted_policy_version IS NULL THEN
        RAISE EXCEPTION 'Store has not accepted the commission policy' USING ERRCODE = '23514';
      END IF;

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items)
      LOOP
        IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'Public storefront order item must be an object' USING ERRCODE = '22023';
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
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product is unavailable or not commission-classified'
            USING ERRCODE = 'P0002';
        END IF;
        order_subtotal := order_subtotal + product_row.price_minor_units::numeric * item_quantity::numeric;
      END LOOP;

      IF order_subtotal > 9223372036854775807 THEN
        RAISE EXCEPTION 'Public storefront order total exceeds supported amount' USING ERRCODE = '22003';
      END IF;

      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', buyer_name, buyer_email, buyer_phone, 'website', buyer_notes);

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes);

      INSERT INTO public.rinovyx_public_order_receipt_confirmations
        (confirmation_id, tenant_id, order_id, token_hash, expires_at)
      VALUES
        (gen_random_uuid(), store_row.id, order_identifier,
         decode(confirmation_token_hash_hex, 'hex'), now() + interval '180 days');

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
         FOR SHARE OF p;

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

      RETURN order_identifier;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 052 is forward-only to preserve public order request evidence.');
};

           OR COALESCE(item ->> 'quantity', '') !~ '^[1-9][0-9]{0,8}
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
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product is unavailable or not commission-classified'
            USING ERRCODE = 'P0002';
        END IF;
        order_subtotal := order_subtotal + product_row.price_minor_units::numeric * item_quantity::numeric;
      END LOOP;

      IF order_subtotal > 9223372036854775807 THEN
        RAISE EXCEPTION 'Public storefront order total exceeds supported amount' USING ERRCODE = '22003';
      END IF;

      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', buyer_name, buyer_email, buyer_phone, 'website', buyer_notes);

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes);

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
         FOR SHARE OF p;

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

      RETURN order_identifier;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 052 is forward-only to preserve public order request evidence.');
};
 THEN
          RAISE EXCEPTION 'Invalid public storefront order item' USING ERRCODE = '22023';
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
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product is unavailable or not commission-classified'
            USING ERRCODE = 'P0002';
        END IF;
        order_subtotal := order_subtotal + product_row.price_minor_units::numeric * item_quantity::numeric;
      END LOOP;

      IF order_subtotal > 9223372036854775807 THEN
        RAISE EXCEPTION 'Public storefront order total exceeds supported amount' USING ERRCODE = '22003';
      END IF;

      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', buyer_name, buyer_email, buyer_phone, 'website', buyer_notes);

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes);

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
         FOR SHARE OF p;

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

      RETURN order_identifier;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 052 is forward-only to preserve public order request evidence.');
};
 THEN
        RAISE EXCEPTION 'Invalid public storefront order request' USING ERRCODE = '22023';
      END IF;
      IF jsonb_typeof(requested_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Public storefront order items must be an array' USING ERRCODE = '22023';
      END IF;
      IF jsonb_array_length(requested_items) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Public storefront order item count is invalid' USING ERRCODE = '22023';
      END IF;

      IF EXISTS (
        SELECT 1
          FROM jsonb_array_elements(requested_items) AS requested(value)
         GROUP BY requested.value ->> 'productId'
        HAVING count(*) > 1
      ) THEN
        RAISE EXCEPTION 'Duplicate product in public storefront order' USING ERRCODE = '22023';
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

      SELECT accepted.policy_version
        INTO accepted_policy_version
        FROM public.rinovyx_store_commission_policy_acceptances accepted
       WHERE accepted.tenant_id = store_row.id
       ORDER BY accepted.accepted_at DESC
       LIMIT 1;
      IF accepted_policy_version IS NULL THEN
        RAISE EXCEPTION 'Store has not accepted the commission policy' USING ERRCODE = '23514';
      END IF;

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items)
      LOOP
        IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'Public storefront order item must be an object' USING ERRCODE = '22023';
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
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product is unavailable or not commission-classified'
            USING ERRCODE = 'P0002';
        END IF;
        order_subtotal := order_subtotal + product_row.price_minor_units::numeric * item_quantity::numeric;
      END LOOP;

      IF order_subtotal > 9223372036854775807 THEN
        RAISE EXCEPTION 'Public storefront order total exceeds supported amount' USING ERRCODE = '22003';
      END IF;

      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', buyer_name, buyer_email, buyer_phone, 'website', buyer_notes);

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes);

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
         FOR SHARE OF p;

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

      RETURN order_identifier;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 052 is forward-only to preserve public order request evidence.');
};

           OR COALESCE(item ->> 'quantity', '') !~ '^[1-9][0-9]{0,8}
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
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product is unavailable or not commission-classified'
            USING ERRCODE = 'P0002';
        END IF;
        order_subtotal := order_subtotal + product_row.price_minor_units::numeric * item_quantity::numeric;
      END LOOP;

      IF order_subtotal > 9223372036854775807 THEN
        RAISE EXCEPTION 'Public storefront order total exceeds supported amount' USING ERRCODE = '22003';
      END IF;

      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', buyer_name, buyer_email, buyer_phone, 'website', buyer_notes);

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes);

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
         FOR SHARE OF p;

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

      RETURN order_identifier;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 052 is forward-only to preserve public order request evidence.');
};
 THEN
          RAISE EXCEPTION 'Invalid public storefront order item' USING ERRCODE = '22023';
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
         FOR SHARE OF p;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Requested product is unavailable or not commission-classified'
            USING ERRCODE = 'P0002';
        END IF;
        order_subtotal := order_subtotal + product_row.price_minor_units::numeric * item_quantity::numeric;
      END LOOP;

      IF order_subtotal > 9223372036854775807 THEN
        RAISE EXCEPTION 'Public storefront order total exceeds supported amount' USING ERRCODE = '22003';
      END IF;

      INSERT INTO public.customers
        (customer_id, tenant_id, record_type, name, email, phone, source, notes)
      VALUES
        (customer_identifier, store_row.id, 'customer', buyer_name, buyer_email, buyer_phone, 'website', buyer_notes);

      INSERT INTO public.orders
        (order_id, tenant_id, customer_id, status, currency_code,
         currency_minor_unit_exponent, subtotal_minor_units, total_minor_units,
         order_origin, notes)
      VALUES
        (order_identifier, store_row.id, customer_identifier, 'draft',
         store_row.currency_code, store_row.currency_minor_unit_exponent,
         order_subtotal::bigint, order_subtotal::bigint, 'storefront', buyer_notes);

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
         FOR SHARE OF p;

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

      RETURN order_identifier;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_public_storefront_order(text, text, text, text, text, jsonb) TO PUBLIC;
  `);
};

exports.down = () => {
  throw new Error('Migration 052 is forward-only to preserve public order request evidence.');
};
