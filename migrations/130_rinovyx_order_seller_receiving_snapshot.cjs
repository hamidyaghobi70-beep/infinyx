exports.shorthands = undefined;

/**
 * Freezes the seller's V1 direct-receiving instructions when a storefront
 * order is accepted. Later seller-setting changes cannot rewrite an order.
 * Buyer disclosure is available only through the order-bound delivery token.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_order_seller_receiving_snapshots (
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    receiving_method text NOT NULL,
    account_holder_name_ciphertext text,
    card_number_ciphertext text,
    iban_ciphertext text,
    card_last_four char(4),
    iban_last_four char(4),
    source_settings_version bigint NOT NULL CHECK (source_settings_version > 0),
    snapshotted_by_user_id uuid NOT NULL,
    snapshotted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id, order_id),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_order_seller_receiving_method_check CHECK (
      receiving_method IN ('cash_on_handoff','card_to_card','iban_transfer')
    ),
    CONSTRAINT rinovyx_order_seller_receiving_fields_check CHECK (
      (receiving_method = 'cash_on_handoff'
        AND account_holder_name_ciphertext IS NULL
        AND card_number_ciphertext IS NULL AND iban_ciphertext IS NULL
        AND card_last_four IS NULL AND iban_last_four IS NULL)
      OR
      (receiving_method = 'card_to_card'
        AND account_holder_name_ciphertext IS NOT NULL
        AND card_number_ciphertext IS NOT NULL AND iban_ciphertext IS NULL
        AND card_last_four ~ '^[0-9]{4}$' AND iban_last_four IS NULL)
      OR
      (receiving_method = 'iban_transfer'
        AND account_holder_name_ciphertext IS NOT NULL
        AND card_number_ciphertext IS NULL AND iban_ciphertext IS NOT NULL
        AND card_last_four IS NULL AND iban_last_four ~ '^[0-9]{4}$')
    ),
    CONSTRAINT rinovyx_order_seller_receiving_ciphertext_shape CHECK (
      (account_holder_name_ciphertext IS NULL OR account_holder_name_ciphertext ~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
      AND (card_number_ciphertext IS NULL OR card_number_ciphertext ~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
      AND (iban_ciphertext IS NULL OR iban_ciphertext ~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
    )
  );

  CREATE FUNCTION public.reject_rinovyx_order_seller_receiving_snapshot_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'Accepted-order seller receiving instructions are immutable'
      USING ERRCODE = '55000';
  END;
  $function$;

  CREATE TRIGGER rinovyx_order_seller_receiving_snapshot_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_order_seller_receiving_snapshots
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_order_seller_receiving_snapshot_mutation();

  CREATE TRIGGER rinovyx_order_seller_receiving_snapshot_no_truncate
    BEFORE TRUNCATE ON public.rinovyx_order_seller_receiving_snapshots
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_rinovyx_order_seller_receiving_snapshot_mutation();

  REVOKE ALL ON TABLE public.rinovyx_order_seller_receiving_snapshots FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_order_seller_receiving_snapshot_mutation() FROM PUBLIC, infinyx_app;
  ALTER TABLE public.rinovyx_order_seller_receiving_snapshots ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_order_seller_receiving_snapshots FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_order_seller_receiving_snapshot_tenant_scope
    ON public.rinovyx_order_seller_receiving_snapshots
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  GRANT SELECT, INSERT ON public.rinovyx_order_seller_receiving_snapshots TO infinyx_app;

  CREATE FUNCTION public.rinovyx_get_buyer_seller_receiving_instructions(
    requested_token_hash bytea
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    credential_row record;
    order_row record;
    snapshot_row record;
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32 THEN
      RETURN NULL;
    END IF;

    SELECT confirmation.tenant_id, confirmation.order_id
      INTO credential_row
      FROM public.rinovyx_public_order_receipt_confirmations AS confirmation
     WHERE confirmation.token_hash = requested_token_hash
       AND confirmation.expires_at > clock_timestamp();
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;

    -- Bind subsequent RLS-protected order and snapshot reads to the tenant
    -- proven by the bearer credential; no row_security bypass is required.
    PERFORM set_config('app.tenant_id', credential_row.tenant_id, true);

    SELECT order_origin, status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = credential_row.tenant_id
       AND order_id = credential_row.order_id;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status NOT IN ('confirmed','fulfilled') THEN
      RETURN NULL;
    END IF;

    SELECT receiving_method, account_holder_name_ciphertext,
           card_number_ciphertext, iban_ciphertext, card_last_four,
           iban_last_four, source_settings_version::text
      INTO snapshot_row
      FROM public.rinovyx_order_seller_receiving_snapshots
     WHERE tenant_id = credential_row.tenant_id
       AND order_id = credential_row.order_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status','not_available');
    END IF;

    RETURN jsonb_build_object(
      'status','available',
      'method',snapshot_row.receiving_method,
      'accountHolderNameCiphertext',snapshot_row.account_holder_name_ciphertext,
      'cardNumberCiphertext',snapshot_row.card_number_ciphertext,
      'ibanCiphertext',snapshot_row.iban_ciphertext,
      'cardLastFour',snapshot_row.card_last_four,
      'ibanLastFour',snapshot_row.iban_last_four,
      'sourceSettingsVersion',snapshot_row.source_settings_version
    );
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_seller_receiving_instructions(bytea) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_seller_receiving_instructions(bytea) TO infinyx_app;
  COMMENT ON FUNCTION public.rinovyx_get_buyer_seller_receiving_instructions(bytea) IS
    'Returns encrypted seller receiving instructions only for the matching unexpired buyer order token after seller acceptance; application decrypts for the buyer response.';
`);

exports.down = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF EXISTS (SELECT 1 FROM public.rinovyx_order_seller_receiving_snapshots) THEN
      RAISE EXCEPTION 'Refusing to remove accepted-order seller receiving snapshots';
    END IF;
  END;
  $preflight$;
  REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_seller_receiving_instructions(bytea) FROM infinyx_app, PUBLIC;
  DROP FUNCTION public.rinovyx_get_buyer_seller_receiving_instructions(bytea);
  REVOKE ALL ON TABLE public.rinovyx_order_seller_receiving_snapshots FROM infinyx_app, PUBLIC;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_order_seller_receiving_snapshot_mutation() FROM infinyx_app, PUBLIC;
  DROP TABLE public.rinovyx_order_seller_receiving_snapshots;
  DROP FUNCTION public.reject_rinovyx_order_seller_receiving_snapshot_mutation();
`);
