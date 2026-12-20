exports.shorthands = undefined;

/**
 * Public, read-only deposit quote. This computes the same per-line amount as
 * the order-intent writer but creates no customer, order, payment, or ledger row.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_quote_public_storefront_deposit(
      requested_slug text,
      requested_items jsonb
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      store_row record;
      seller_acceptance record;
      item jsonb;
      product_row record;
      item_quantity integer;
      line_total numeric;
      line_deposit bigint;
      product_total numeric := 0;
      deposit_total numeric := 0;
      lines jsonb := '[]'::jsonb;
    BEGIN
      IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(requested_items) AS requested(value)
         GROUP BY requested.value ->> 'productId'
        HAVING count(*) > 1
      ) THEN
        RAISE EXCEPTION 'Duplicate product in deposit quote' USING ERRCODE = '22023';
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

      SELECT acceptance.accepted_rate_policy_version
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

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items)
      LOOP
        IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'Deposit quote item must be an object' USING ERRCODE = '22023';
        END IF;
        IF (SELECT count(*) FROM jsonb_object_keys(item)) <> 2
           OR COALESCE(item ->> 'productId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}
        item_quantity := (item ->> 'quantity')::integer;
        SELECT p.product_id, p.name, p.price_minor_units,
               p.category_code, rate.rate_bps
          INTO product_row
          FROM public.products p
          JOIN public.rinovyx_commission_category_rates rate
            ON rate.policy_version = seller_acceptance.accepted_rate_policy_version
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

        line_total := product_row.price_minor_units::numeric * item_quantity::numeric;
        line_deposit := public.rinovyx_calculate_deposit_minor_units(
          line_total::bigint, product_row.rate_bps
        );
        IF line_total > 9223372036854775807
           OR line_deposit < 1
           OR line_deposit::numeric >= line_total THEN
          RAISE EXCEPTION 'Deposit quote amount is outside supported bounds' USING ERRCODE = '22003';
        END IF;

        product_total := product_total + line_total;
        deposit_total := deposit_total + line_deposit;
        IF product_total > 9223372036854775807
           OR deposit_total > 9223372036854775807
           OR deposit_total >= product_total THEN
          RAISE EXCEPTION 'Deposit quote totals are outside supported bounds' USING ERRCODE = '22003';
        END IF;
        lines := lines || jsonb_build_array(jsonb_build_object(
          'productId', product_row.product_id,
          'productName', product_row.name,
          'quantity', item_quantity,
          'lineTotalMinorUnits', line_total::bigint,
          'rateBps', product_row.rate_bps,
          'depositMinorUnits', line_deposit,
          'sellerRemainingMinorUnits', (line_total - line_deposit)::bigint
        ));
      END LOOP;

      RETURN jsonb_build_object(
        'productTotalMinorUnits', product_total::bigint,
        'depositMinorUnits', deposit_total::bigint,
        'sellerRemainingMinorUnits', (product_total - deposit_total)::bigint,
        'currencyCode', store_row.currency_code,
        'currencyMinorUnitExponent', store_row.currency_minor_unit_exponent,
        'ratePolicyVersion', seller_acceptance.accepted_rate_policy_version,
        'depositLines', lines
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) TO infinyx_app;
    COMMENT ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb)
      IS 'Returns a read-only server-calculated deposit quote; creates no order, payment, or financial ledger event.';
  `);
};

exports.down = () => {
  throw new Error('Migration 110 is forward-only to preserve the quote calculation contract.');
};

         OR jsonb_typeof(requested_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid public deposit quote request' USING ERRCODE = '22023';
      END IF;
      IF jsonb_array_length(requested_items) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Invalid public deposit quote item count' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(requested_items) AS requested(value)
         GROUP BY requested.value ->> 'productId'
        HAVING count(*) > 1
      ) THEN
        RAISE EXCEPTION 'Duplicate product in deposit quote' USING ERRCODE = '22023';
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

      SELECT acceptance.accepted_rate_policy_version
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

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items)
      LOOP
        IF jsonb_typeof(item) IS DISTINCT FROM 'object'
           OR (SELECT count(*) FROM jsonb_object_keys(item)) <> 2
           OR COALESCE(item ->> 'productId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           OR COALESCE(item ->> 'quantity', '') !~ '^[1-9][0-9]{0,3}$' THEN
          RAISE EXCEPTION 'Invalid deposit quote item' USING ERRCODE = '22023';
        END IF;
        item_quantity := (item ->> 'quantity')::integer;
        SELECT p.product_id, p.name, p.price_minor_units,
               p.category_code, rate.rate_bps
          INTO product_row
          FROM public.products p
          JOIN public.rinovyx_commission_category_rates rate
            ON rate.policy_version = seller_acceptance.accepted_rate_policy_version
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

        line_total := product_row.price_minor_units::numeric * item_quantity::numeric;
        line_deposit := floor(
          (line_total * product_row.rate_bps::numeric + 5000) / 10000
        )::bigint;
        IF line_total > 9223372036854775807
           OR line_deposit < 1
           OR line_deposit::numeric >= line_total THEN
          RAISE EXCEPTION 'Deposit quote amount is outside supported bounds' USING ERRCODE = '22003';
        END IF;

        product_total := product_total + line_total;
        deposit_total := deposit_total + line_deposit;
        IF product_total > 9223372036854775807
           OR deposit_total > 9223372036854775807
           OR deposit_total >= product_total THEN
          RAISE EXCEPTION 'Deposit quote totals are outside supported bounds' USING ERRCODE = '22003';
        END IF;
        lines := lines || jsonb_build_array(jsonb_build_object(
          'productId', product_row.product_id,
          'productName', product_row.name,
          'quantity', item_quantity,
          'lineTotalMinorUnits', line_total::bigint,
          'rateBps', product_row.rate_bps,
          'depositMinorUnits', line_deposit,
          'sellerRemainingMinorUnits', (line_total - line_deposit)::bigint
        ));
      END LOOP;

      RETURN jsonb_build_object(
        'productTotalMinorUnits', product_total::bigint,
        'depositMinorUnits', deposit_total::bigint,
        'sellerRemainingMinorUnits', (product_total - deposit_total)::bigint,
        'currencyCode', store_row.currency_code,
        'currencyMinorUnitExponent', store_row.currency_minor_unit_exponent,
        'ratePolicyVersion', seller_acceptance.accepted_rate_policy_version,
        'depositLines', lines
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) TO infinyx_app;
    COMMENT ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb)
      IS 'Returns a read-only server-calculated deposit quote; creates no order, payment, or financial ledger event.';
  `);
};

exports.down = () => {
  throw new Error('Migration 110 is forward-only to preserve the quote calculation contract.');
};

           OR COALESCE(item ->> 'quantity', '') !~ '^[1-9][0-9]{0,3}
        item_quantity := (item ->> 'quantity')::integer;
        SELECT p.product_id, p.name, p.price_minor_units,
               p.category_code, rate.rate_bps
          INTO product_row
          FROM public.products p
          JOIN public.rinovyx_commission_category_rates rate
            ON rate.policy_version = seller_acceptance.accepted_rate_policy_version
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

        line_total := product_row.price_minor_units::numeric * item_quantity::numeric;
        line_deposit := floor(
          (line_total * product_row.rate_bps::numeric + 5000) / 10000
        )::bigint;
        IF line_total > 9223372036854775807
           OR line_deposit < 1
           OR line_deposit::numeric >= line_total THEN
          RAISE EXCEPTION 'Deposit quote amount is outside supported bounds' USING ERRCODE = '22003';
        END IF;

        product_total := product_total + line_total;
        deposit_total := deposit_total + line_deposit;
        IF product_total > 9223372036854775807
           OR deposit_total > 9223372036854775807
           OR deposit_total >= product_total THEN
          RAISE EXCEPTION 'Deposit quote totals are outside supported bounds' USING ERRCODE = '22003';
        END IF;
        lines := lines || jsonb_build_array(jsonb_build_object(
          'productId', product_row.product_id,
          'productName', product_row.name,
          'quantity', item_quantity,
          'lineTotalMinorUnits', line_total::bigint,
          'rateBps', product_row.rate_bps,
          'depositMinorUnits', line_deposit,
          'sellerRemainingMinorUnits', (line_total - line_deposit)::bigint
        ));
      END LOOP;

      RETURN jsonb_build_object(
        'productTotalMinorUnits', product_total::bigint,
        'depositMinorUnits', deposit_total::bigint,
        'sellerRemainingMinorUnits', (product_total - deposit_total)::bigint,
        'currencyCode', store_row.currency_code,
        'currencyMinorUnitExponent', store_row.currency_minor_unit_exponent,
        'ratePolicyVersion', seller_acceptance.accepted_rate_policy_version,
        'depositLines', lines
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) TO infinyx_app;
    COMMENT ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb)
      IS 'Returns a read-only server-calculated deposit quote; creates no order, payment, or financial ledger event.';
  `);
};

exports.down = () => {
  throw new Error('Migration 110 is forward-only to preserve the quote calculation contract.');
};

         OR jsonb_typeof(requested_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid public deposit quote request' USING ERRCODE = '22023';
      END IF;
      IF jsonb_array_length(requested_items) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Invalid public deposit quote item count' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(requested_items) AS requested(value)
         GROUP BY requested.value ->> 'productId'
        HAVING count(*) > 1
      ) THEN
        RAISE EXCEPTION 'Duplicate product in deposit quote' USING ERRCODE = '22023';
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

      SELECT acceptance.accepted_rate_policy_version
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

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items)
      LOOP
        IF jsonb_typeof(item) IS DISTINCT FROM 'object'
           OR (SELECT count(*) FROM jsonb_object_keys(item)) <> 2
           OR COALESCE(item ->> 'productId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           OR COALESCE(item ->> 'quantity', '') !~ '^[1-9][0-9]{0,3}$' THEN
          RAISE EXCEPTION 'Invalid deposit quote item' USING ERRCODE = '22023';
        END IF;
        item_quantity := (item ->> 'quantity')::integer;
        SELECT p.product_id, p.name, p.price_minor_units,
               p.category_code, rate.rate_bps
          INTO product_row
          FROM public.products p
          JOIN public.rinovyx_commission_category_rates rate
            ON rate.policy_version = seller_acceptance.accepted_rate_policy_version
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

        line_total := product_row.price_minor_units::numeric * item_quantity::numeric;
        line_deposit := floor(
          (line_total * product_row.rate_bps::numeric + 5000) / 10000
        )::bigint;
        IF line_total > 9223372036854775807
           OR line_deposit < 1
           OR line_deposit::numeric >= line_total THEN
          RAISE EXCEPTION 'Deposit quote amount is outside supported bounds' USING ERRCODE = '22003';
        END IF;

        product_total := product_total + line_total;
        deposit_total := deposit_total + line_deposit;
        IF product_total > 9223372036854775807
           OR deposit_total > 9223372036854775807
           OR deposit_total >= product_total THEN
          RAISE EXCEPTION 'Deposit quote totals are outside supported bounds' USING ERRCODE = '22003';
        END IF;
        lines := lines || jsonb_build_array(jsonb_build_object(
          'productId', product_row.product_id,
          'productName', product_row.name,
          'quantity', item_quantity,
          'lineTotalMinorUnits', line_total::bigint,
          'rateBps', product_row.rate_bps,
          'depositMinorUnits', line_deposit,
          'sellerRemainingMinorUnits', (line_total - line_deposit)::bigint
        ));
      END LOOP;

      RETURN jsonb_build_object(
        'productTotalMinorUnits', product_total::bigint,
        'depositMinorUnits', deposit_total::bigint,
        'sellerRemainingMinorUnits', (product_total - deposit_total)::bigint,
        'currencyCode', store_row.currency_code,
        'currencyMinorUnitExponent', store_row.currency_minor_unit_exponent,
        'ratePolicyVersion', seller_acceptance.accepted_rate_policy_version,
        'depositLines', lines
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) TO infinyx_app;
    COMMENT ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb)
      IS 'Returns a read-only server-calculated deposit quote; creates no order, payment, or financial ledger event.';
  `);
};

exports.down = () => {
  throw new Error('Migration 110 is forward-only to preserve the quote calculation contract.');
};
 THEN
          RAISE EXCEPTION 'Invalid deposit quote item fields' USING ERRCODE = '22023';
        END IF;
        item_quantity := (item ->> 'quantity')::integer;
        SELECT p.product_id, p.name, p.price_minor_units,
               p.category_code, rate.rate_bps
          INTO product_row
          FROM public.products p
          JOIN public.rinovyx_commission_category_rates rate
            ON rate.policy_version = seller_acceptance.accepted_rate_policy_version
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

        line_total := product_row.price_minor_units::numeric * item_quantity::numeric;
        line_deposit := floor(
          (line_total * product_row.rate_bps::numeric + 5000) / 10000
        )::bigint;
        IF line_total > 9223372036854775807
           OR line_deposit < 1
           OR line_deposit::numeric >= line_total THEN
          RAISE EXCEPTION 'Deposit quote amount is outside supported bounds' USING ERRCODE = '22003';
        END IF;

        product_total := product_total + line_total;
        deposit_total := deposit_total + line_deposit;
        IF product_total > 9223372036854775807
           OR deposit_total > 9223372036854775807
           OR deposit_total >= product_total THEN
          RAISE EXCEPTION 'Deposit quote totals are outside supported bounds' USING ERRCODE = '22003';
        END IF;
        lines := lines || jsonb_build_array(jsonb_build_object(
          'productId', product_row.product_id,
          'productName', product_row.name,
          'quantity', item_quantity,
          'lineTotalMinorUnits', line_total::bigint,
          'rateBps', product_row.rate_bps,
          'depositMinorUnits', line_deposit,
          'sellerRemainingMinorUnits', (line_total - line_deposit)::bigint
        ));
      END LOOP;

      RETURN jsonb_build_object(
        'productTotalMinorUnits', product_total::bigint,
        'depositMinorUnits', deposit_total::bigint,
        'sellerRemainingMinorUnits', (product_total - deposit_total)::bigint,
        'currencyCode', store_row.currency_code,
        'currencyMinorUnitExponent', store_row.currency_minor_unit_exponent,
        'ratePolicyVersion', seller_acceptance.accepted_rate_policy_version,
        'depositLines', lines
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) TO infinyx_app;
    COMMENT ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb)
      IS 'Returns a read-only server-calculated deposit quote; creates no order, payment, or financial ledger event.';
  `);
};

exports.down = () => {
  throw new Error('Migration 110 is forward-only to preserve the quote calculation contract.');
};

         OR jsonb_typeof(requested_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid public deposit quote request' USING ERRCODE = '22023';
      END IF;
      IF jsonb_array_length(requested_items) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Invalid public deposit quote item count' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(requested_items) AS requested(value)
         GROUP BY requested.value ->> 'productId'
        HAVING count(*) > 1
      ) THEN
        RAISE EXCEPTION 'Duplicate product in deposit quote' USING ERRCODE = '22023';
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

      SELECT acceptance.accepted_rate_policy_version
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

      FOR item IN SELECT value FROM jsonb_array_elements(requested_items)
      LOOP
        IF jsonb_typeof(item) IS DISTINCT FROM 'object'
           OR (SELECT count(*) FROM jsonb_object_keys(item)) <> 2
           OR COALESCE(item ->> 'productId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           OR COALESCE(item ->> 'quantity', '') !~ '^[1-9][0-9]{0,3}$' THEN
          RAISE EXCEPTION 'Invalid deposit quote item' USING ERRCODE = '22023';
        END IF;
        item_quantity := (item ->> 'quantity')::integer;
        SELECT p.product_id, p.name, p.price_minor_units,
               p.category_code, rate.rate_bps
          INTO product_row
          FROM public.products p
          JOIN public.rinovyx_commission_category_rates rate
            ON rate.policy_version = seller_acceptance.accepted_rate_policy_version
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

        line_total := product_row.price_minor_units::numeric * item_quantity::numeric;
        line_deposit := floor(
          (line_total * product_row.rate_bps::numeric + 5000) / 10000
        )::bigint;
        IF line_total > 9223372036854775807
           OR line_deposit < 1
           OR line_deposit::numeric >= line_total THEN
          RAISE EXCEPTION 'Deposit quote amount is outside supported bounds' USING ERRCODE = '22003';
        END IF;

        product_total := product_total + line_total;
        deposit_total := deposit_total + line_deposit;
        IF product_total > 9223372036854775807
           OR deposit_total > 9223372036854775807
           OR deposit_total >= product_total THEN
          RAISE EXCEPTION 'Deposit quote totals are outside supported bounds' USING ERRCODE = '22003';
        END IF;
        lines := lines || jsonb_build_array(jsonb_build_object(
          'productId', product_row.product_id,
          'productName', product_row.name,
          'quantity', item_quantity,
          'lineTotalMinorUnits', line_total::bigint,
          'rateBps', product_row.rate_bps,
          'depositMinorUnits', line_deposit,
          'sellerRemainingMinorUnits', (line_total - line_deposit)::bigint
        ));
      END LOOP;

      RETURN jsonb_build_object(
        'productTotalMinorUnits', product_total::bigint,
        'depositMinorUnits', deposit_total::bigint,
        'sellerRemainingMinorUnits', (product_total - deposit_total)::bigint,
        'currencyCode', store_row.currency_code,
        'currencyMinorUnitExponent', store_row.currency_minor_unit_exponent,
        'ratePolicyVersion', seller_acceptance.accepted_rate_policy_version,
        'depositLines', lines
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb) TO infinyx_app;
    COMMENT ON FUNCTION public.rinovyx_quote_public_storefront_deposit(text, jsonb)
      IS 'Returns a read-only server-calculated deposit quote; creates no order, payment, or financial ledger event.';
  `);
};

exports.down = () => {
  throw new Error('Migration 110 is forward-only to preserve the quote calculation contract.');
};
