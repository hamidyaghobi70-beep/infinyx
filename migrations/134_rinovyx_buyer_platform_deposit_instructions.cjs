exports.shorthands = undefined;

/**
 * Exposes only the immutable buyer deposit amount for an order-bound,
 * unexpired storefront credential. Bank destination values remain runtime
 * secrets and are added by the API only after this authorization succeeds.
 */
exports.up = pgm => pgm.sql(`
  CREATE FUNCTION public.rinovyx_get_buyer_platform_deposit_instructions(
    requested_token_hash bytea
  ) RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    credential_row record;
    order_row record;
    snapshot_row record;
    now_at timestamptz := clock_timestamp();
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32 THEN
      RAISE EXCEPTION 'Invalid buyer deposit-instructions credential' USING ERRCODE = '22023';
    END IF;

    SELECT tenant_id, order_id, expires_at, confirmed_at
      INTO credential_row
      FROM public.rinovyx_public_order_receipt_confirmations
     WHERE token_hash = requested_token_hash;

    IF NOT FOUND OR credential_row.expires_at <= now_at THEN
      RETURN jsonb_build_object('status', 'credential_unavailable');
    END IF;
    IF credential_row.confirmed_at IS NOT NULL THEN
      RETURN jsonb_build_object('status', 'order_already_completed');
    END IF;

    SELECT order_origin
      INTO order_row
      FROM public.orders
     WHERE tenant_id = credential_row.tenant_id
       AND order_id = credential_row.order_id;

    IF NOT FOUND OR order_row.order_origin <> 'storefront' THEN
      RETURN jsonb_build_object('status', 'credential_unavailable');
    END IF;

    SELECT deposit_minor_units, currency_code
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = credential_row.tenant_id
       AND order_id = credential_row.order_id;

    IF NOT FOUND OR snapshot_row.deposit_minor_units IS NULL OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN jsonb_build_object('status', 'instructions_unavailable');
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = credential_row.tenant_id
         AND order_id = credential_row.order_id
         AND event_type IN ('payment_reported', 'deposit_verified')
    ) THEN
      RETURN jsonb_build_object('status', 'deposit_declaration_already_submitted');
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = credential_row.tenant_id
         AND order_id = credential_row.order_id
         AND event_type IN ('seller_rejected', 'refund_initiated')
    ) THEN
      RETURN jsonb_build_object('status', 'instructions_unavailable');
    END IF;

    RETURN jsonb_build_object(
      'status', 'available',
      'amountMinorUnits', snapshot_row.deposit_minor_units::text,
      'currencyCode', snapshot_row.currency_code
    );
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_platform_deposit_instructions(bytea) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_platform_deposit_instructions(bytea) TO infinyx_app;
`);

exports.down = pgm => {
  throw new Error('Migration 134 is forward-only; preserve buyer deposit instruction authorization history.');
};
