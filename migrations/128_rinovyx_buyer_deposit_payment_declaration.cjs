exports.shorthands = undefined;

/**
 * Buyer-scoped V1 card-to-card deposit declaration.
 * The bearer credential proves order ownership; the database derives the
 * amount and tenant from immutable records. A declaration is not bank proof.
 */
exports.up = pgm => pgm.sql(`
  CREATE FUNCTION public.rinovyx_submit_buyer_deposit_payment_declaration(
    requested_token_hash bytea,
    requested_idempotency_key text,
    requested_destination_account_ref text,
    requested_transfer_reference text
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    credential_row record;
    order_row record;
    expected_amount bigint;
    existing_declaration record;
    new_declaration_id uuid;
    now_at timestamptz := clock_timestamp();
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,96}$'
       OR requested_destination_account_ref IS NULL
       OR requested_destination_account_ref !~ '^[A-Za-z0-9._:-]{3,64}$'
       OR requested_transfer_reference IS NULL
       OR requested_transfer_reference !~ '^[A-Za-z0-9._:-]{4,96}$' THEN
      RAISE EXCEPTION 'Invalid buyer deposit declaration' USING ERRCODE = '22023';
    END IF;

    SELECT tenant_id, order_id, expires_at, confirmed_at
      INTO credential_row
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash
     FOR UPDATE;
    IF NOT FOUND OR credential_row.expires_at <= now_at THEN
      RETURN jsonb_build_object('status', 'credential_unavailable');
    END IF;

    SELECT tenant_id, order_id, order_origin
      INTO order_row
      FROM public.orders
     WHERE tenant_id = credential_row.tenant_id
       AND order_id = credential_row.order_id
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront' THEN
      RETURN jsonb_build_object('status', 'credential_unavailable');
    END IF;
    IF credential_row.confirmed_at IS NOT NULL THEN
      RETURN jsonb_build_object('status', 'order_already_completed');
    END IF;

    PERFORM set_config('app.tenant_id', credential_row.tenant_id, true);

    SELECT deposit_minor_units
      INTO expected_amount
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = credential_row.tenant_id
       AND order_id = credential_row.order_id;
    IF NOT FOUND OR expected_amount IS NULL OR expected_amount < 1 THEN
      RAISE EXCEPTION 'Buyer deposit declaration requires an immutable deposit snapshot'
        USING ERRCODE = '23514';
    END IF;

    SELECT declaration_id, amount_minor_units, destination_account_ref, transfer_reference
      INTO existing_declaration
      FROM public.rinovyx_deposit_payment_declarations
     WHERE tenant_id = credential_row.tenant_id
       AND order_id = credential_row.order_id
       AND idempotency_key = requested_idempotency_key;
    IF FOUND THEN
      IF existing_declaration.amount_minor_units <> expected_amount
         OR existing_declaration.destination_account_ref <> requested_destination_account_ref
         OR existing_declaration.transfer_reference <> requested_transfer_reference THEN
        RAISE EXCEPTION 'Buyer deposit declaration idempotency key was reused'
          USING ERRCODE = '23505';
      END IF;
      RETURN jsonb_build_object(
        'status', 'replayed',
        'declarationId', existing_declaration.declaration_id,
        'amountMinorUnits', existing_declaration.amount_minor_units
      );
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = credential_row.tenant_id
         AND order_id = credential_row.order_id
         AND event_type = 'deposit_verified'
    ) THEN
      RETURN jsonb_build_object('status', 'deposit_already_verified');
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = credential_row.tenant_id
         AND order_id = credential_row.order_id
         AND event_type IN ('payment_reported', 'seller_rejected', 'refund_initiated')
    ) THEN
      RETURN jsonb_build_object('status', 'payment_declaration_not_available');
    END IF;

    new_declaration_id := gen_random_uuid();
    INSERT INTO public.rinovyx_deposit_payment_declarations (
      declaration_id, tenant_id, order_id, idempotency_key,
      amount_minor_units, destination_account_ref, transfer_reference, declared_at
    ) VALUES (
      new_declaration_id, credential_row.tenant_id, credential_row.order_id,
      requested_idempotency_key, expected_amount,
      requested_destination_account_ref, requested_transfer_reference, now_at
    );

    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, declaration_id, event_type,
      idempotency_key, amount_minor_units, destination_account_ref,
      transfer_reference, actor_type, occurred_at
    ) VALUES (
      gen_random_uuid(), credential_row.tenant_id, credential_row.order_id,
      new_declaration_id, 'payment_reported',
      'buyer-payment-reported:' || md5(credential_row.order_id::text || ':' || requested_idempotency_key),
      expected_amount, requested_destination_account_ref,
      requested_transfer_reference, 'buyer', now_at
    );

    RETURN jsonb_build_object(
      'status', 'submitted',
      'declarationId', new_declaration_id,
      'amountMinorUnits', expected_amount
    );
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_deposit_payment_declaration(bytea, text, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_submit_buyer_deposit_payment_declaration(bytea, text, text, text) TO infinyx_app;
  COMMENT ON FUNCTION public.rinovyx_submit_buyer_deposit_payment_declaration(bytea, text, text, text) IS
    'Accepts an order-bound buyer card-to-card transfer declaration. Amount and tenant are derived from immutable order records. This does not verify bank settlement or authorize deposit_verified.';
`);

exports.down = () => {
  throw new Error('Migration 128 is forward-only to preserve buyer payment declaration evidence.');
};
