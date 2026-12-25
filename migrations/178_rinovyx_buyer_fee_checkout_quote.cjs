exports.shorthands = undefined;

/**
 * Read-only, authenticated buyer fee-checkout quote.
 * This migration does not reserve, capture, release, grant, or redeem credit
 * and has no external payment-provider integration.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regprocedure('public.rinovyx_get_buyer_fee_checkout_quote(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'Buyer fee checkout quote function already exists; refusing unknown definition';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_rinovyx_wallet_executor')
     OR to_regclass('public.rinovyx_buyer_order_account_links') IS NULL
     OR to_regclass('public.rinovyx_deposit_order_snapshots') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallets') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallet_ledger_entries') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallet_reservations') IS NULL
     OR to_regclass('public.rinovyx_deposit_ledger_events') IS NULL THEN
    RAISE EXCEPTION 'Buyer fee checkout quote prerequisites are missing';
  END IF;
END;
$preflight$;

GRANT SELECT (order_id,buyer_user_id,tenant_id)
  ON public.rinovyx_buyer_order_account_links TO infinyx_rinovyx_wallet_executor;
GRANT SELECT (order_id,tenant_id,status,cancelled_at,order_origin)
  ON public.orders TO infinyx_rinovyx_wallet_executor;
GRANT SELECT (tenant_id,order_id,deposit_minor_units,currency_code,currency_minor_unit_exponent)
  ON public.rinovyx_deposit_order_snapshots TO infinyx_rinovyx_wallet_executor;
GRANT SELECT (tenant_id,order_id,event_type)
  ON public.rinovyx_deposit_ledger_events TO infinyx_rinovyx_wallet_executor;

SET LOCAL ROLE infinyx_rinovyx_wallet_executor;
CREATE FUNCTION public.rinovyx_get_buyer_fee_checkout_quote(requested_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $function$
DECLARE
  actor uuid;
  order_tenant text;
  snapshot_row record;
  wallet_row record;
  granted bigint := 0;
  redeemed bigint := 0;
  reserved bigint := 0;
  available bigint := 0;
  applicable bigint := 0;
  already_verified boolean := false;
BEGIN
  BEGIN
    actor := NULLIF(current_setting('app.user_id', true), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Authenticated buyer context required' USING ERRCODE = '42501';
  END;
  IF actor IS NULL OR requested_order_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated buyer and order are required' USING ERRCODE = '42501';
  END IF;

  SELECT link.tenant_id
    INTO order_tenant
    FROM public.rinovyx_buyer_order_account_links link
   WHERE link.order_id = requested_order_id
     AND link.buyer_user_id = actor;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind','not_found');
  END IF;

  SELECT snapshot.deposit_minor_units, snapshot.currency_code,
         snapshot.currency_minor_unit_exponent
    INTO snapshot_row
    FROM public.rinovyx_deposit_order_snapshots snapshot
   WHERE snapshot.tenant_id = order_tenant
     AND snapshot.order_id = requested_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind','fee_snapshot_unavailable');
  END IF;
  IF snapshot_row.currency_code <> 'IRR' OR snapshot_row.currency_minor_unit_exponent <> 0
     OR snapshot_row.deposit_minor_units <= 0 THEN
    RAISE EXCEPTION 'Unsupported buyer fee checkout currency or amount' USING ERRCODE = '23514';
  END IF;

  SELECT EXISTS (
    SELECT event.event_type FROM public.rinovyx_deposit_ledger_events event
     WHERE event.tenant_id = order_tenant
       AND event.order_id = requested_order_id
       AND event.event_type = 'deposit_verified'
  ) INTO already_verified;
  IF already_verified THEN
    RETURN jsonb_build_object('kind','already_paid');
  END IF;

  IF NOT EXISTS (
    SELECT order_row.order_id
      FROM public.orders order_row
     WHERE order_row.order_id = requested_order_id
       AND order_row.tenant_id = order_tenant
       AND order_row.order_origin = 'storefront'
       AND order_row.status = 'draft'
       AND order_row.cancelled_at IS NULL
  ) THEN
    RETURN jsonb_build_object('kind','not_found');
  END IF;

  SELECT status INTO wallet_row
    FROM public.rinovyx_buyer_wallets
   WHERE buyer_user_id = actor;
  IF NOT FOUND OR wallet_row.status <> 'active' THEN
    available := 0;
  ELSE
    SELECT
      COALESCE(sum(entry.amount_minor_units) FILTER (
        WHERE entry.entry_type IN ('credit_granted','administrative_credit')
      ),0)::bigint,
      COALESCE(sum(entry.amount_minor_units) FILTER (
        WHERE entry.entry_type IN ('credit_redeemed','administrative_debit')
      ),0)::bigint
      INTO granted, redeemed
      FROM public.rinovyx_buyer_wallet_ledger_entries entry
     WHERE entry.buyer_user_id = actor;

    SELECT COALESCE(sum(reservation.amount_minor_units),0)::bigint
      INTO reserved
      FROM public.rinovyx_buyer_wallet_reservations reservation
     WHERE reservation.buyer_user_id = actor
       AND reservation.status = 'reserved';

    available := granted - redeemed - reserved;
    IF available < 0 THEN
      RAISE EXCEPTION 'Buyer wallet ledger does not reconcile to a non-negative available balance'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  applicable := LEAST(snapshot_row.deposit_minor_units, available);
  RETURN jsonb_build_object(
    'kind','quote',
    'orderId',requested_order_id,
    'currencyCode',snapshot_row.currency_code,
    'currencyMinorUnitExponent',snapshot_row.currency_minor_unit_exponent,
    'grossFeeMinorUnits',snapshot_row.deposit_minor_units::text,
    'availableCreditMinorUnits',available::text,
    'maxCreditApplicableMinorUnits',applicable::text,
    'remainingFeeIfAppliedMinorUnits',(snapshot_row.deposit_minor_units - applicable)::text
  );
END;
$function$;

GRANT infinyx_rinovyx_wallet_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_wallet_executor;
ALTER FUNCTION public.rinovyx_get_buyer_fee_checkout_quote(uuid)
  OWNER TO infinyx_rinovyx_wallet_executor;
REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_fee_checkout_quote(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_fee_checkout_quote(uuid) TO infinyx_app;

COMMENT ON FUNCTION public.rinovyx_get_buyer_fee_checkout_quote(uuid) IS
  'Read-only server-calculated fee quote for an order securely claimed by the authenticated buyer; exposes internal credit applicability only and never calls external payment systems.';
RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_wallet_executor;
  REVOKE SET OPTION FOR infinyx_rinovyx_wallet_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 178 is forward-only to preserve the stable buyer fee quote contract.');
};
