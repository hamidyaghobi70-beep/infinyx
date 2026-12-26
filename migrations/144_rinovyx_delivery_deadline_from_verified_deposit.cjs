exports.shorthands = undefined;

/**
 * The 72-hour seller fulfilment clock begins when finance approval commits the
 * authoritative deposit_verified event and makes the order available to the
 * seller. Seller acceptance time is not the start of this clock.
 */
exports.up = pgm => pgm.sql(`
  CREATE OR REPLACE FUNCTION public.rinovyx_get_public_order_status(requested_token_hash bytea)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    result jsonb;
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32 THEN
      RETURN NULL;
    END IF;

    SELECT jsonb_build_object(
      'orderId', orders.order_id,
      'status', orders.status,
      'fulfillmentStatus', orders.fulfillment_status,
      'buyerReceivedAt', orders.buyer_received_at,
      'sellerDeliveryDueAt', (
        SELECT event.occurred_at + interval '72 hours'
          FROM public.rinovyx_deposit_ledger_events event
         WHERE event.tenant_id = orders.tenant_id
           AND event.order_id = orders.order_id
           AND event.event_type = 'deposit_verified'
         ORDER BY event.occurred_at, event.event_id
         LIMIT 1
      ),
      'currencyCode', orders.currency_code,
      'currencyMinorUnitExponent', orders.currency_minor_unit_exponent,
      'totalMinorUnits', COALESCE(snapshot.payable_total_minor_units, orders.total_minor_units)::text,
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'productName', item.product_name_snapshot,
          'quantity', item.quantity,
          'lineTotalMinorUnits', item.line_total_minor_units::text,
          'currencyCode', item.currency_code
        ) ORDER BY item.created_at, item.order_item_id)
        FROM public.order_items item
        WHERE item.tenant_id = orders.tenant_id AND item.order_id = orders.order_id
      ), '[]'::jsonb)
    )
    INTO result
    FROM public.rinovyx_public_order_receipt_confirmations confirmation
    JOIN public.orders orders
      ON orders.tenant_id = confirmation.tenant_id
     AND orders.order_id = confirmation.order_id
    LEFT JOIN public.rinovyx_order_financial_snapshots snapshot
      ON snapshot.tenant_id = orders.tenant_id
     AND snapshot.order_id = orders.order_id
    WHERE confirmation.token_hash = requested_token_hash
      AND confirmation.expires_at > clock_timestamp();

    RETURN result;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_get_public_order_status(bytea) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_status(bytea) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 144 is forward-only: the buyer delivery deadline must remain anchored to verified deposit approval.');
};
