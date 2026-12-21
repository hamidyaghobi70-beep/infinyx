exports.shorthands = undefined;

/**
 * Scopes trusted settlement ledger/journal/outbox writes to the validated order
 * tenant, then restores the caller's prior transaction-local tenant context.
 */
exports.up = pgm => pgm.sql(`
CREATE OR REPLACE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_row record;
    snapshot_row record;
    verified_row record;
    delivered_row record;
    settlement_batch uuid;
    previous_tenant_context text;
  BEGIN
    SELECT order_origin, status, fulfillment_status
      INTO order_row
      FROM public.orders
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront'
       OR order_row.status <> 'confirmed'
       OR order_row.fulfillment_status <> 'dispatched' THEN
      RETURN false;
    END IF;

    SELECT state, deadline_at
      INTO workflow_row
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = requested_tenant AND order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR workflow_row.state NOT IN ('buyer_confirmed','auto_confirmed') THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'auto_confirmed'
       AND workflow_row.deadline_at > clock_timestamp() THEN
      RETURN false;
    END IF;
    IF workflow_row.state = 'buyer_confirmed' AND NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'buyer_receipt_confirmed'
    ) THEN
      RETURN false;
    END IF;

    SELECT deposit_minor_units, currency_code, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF NOT FOUND OR snapshot_row.deposit_minor_units < 1 THEN
      RETURN false;
    END IF;

    SELECT event_id, amount_minor_units
      INTO verified_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'deposit_verified';
    IF NOT FOUND OR verified_row.amount_minor_units <> snapshot_row.deposit_minor_units THEN
      RETURN false;
    END IF;

    SELECT event_id INTO delivered_row
      FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id = requested_tenant AND order_id = requested_order
       AND event_type = 'delivered';
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND event_type = 'seller_accepted'
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund_row
       WHERE refund_row.tenant_id = requested_tenant
         AND refund_row.order_id = requested_order
         AND refund_row.event_type IN ('refund_initiated','refund_completed')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
       WHERE buyer_case.tenant_id = requested_tenant
         AND buyer_case.order_id = requested_order
         AND buyer_case.state IN ('open','responded')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_financial_settlement_holds hold_row
       WHERE hold_row.tenant_id = requested_tenant
         AND hold_row.order_id = requested_order
         AND hold_row.released_at IS NULL
    ) THEN
      RETURN false;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_financial_journal_batches
       WHERE tenant_id = requested_tenant AND order_id = requested_order
         AND source_operation = 'commission_settlement'
    ) THEN
      RETURN true;
    END IF;

    previous_tenant_context := current_setting('app.tenant_id', true);
    PERFORM set_config('app.tenant_id', requested_tenant, true);

    INSERT INTO public.rinovyx_deposit_ledger_events(
      event_id, tenant_id, order_id, event_type, idempotency_key,
      amount_minor_units, actor_type, occurred_at
    ) VALUES (
      gen_random_uuid(), requested_tenant, requested_order,
      'platform_share_recognized',
      'platform-share-recognized:' || requested_order::text,
      snapshot_row.deposit_minor_units, 'system', clock_timestamp()
    );

    settlement_batch := public.rinovyx_post_financial_batch(
      requested_tenant, requested_order, delivered_row.event_id,
      'commission_settlement', snapshot_row.currency_code,
      snapshot_row.commission_policy_version,
      '2100', 'Buyer deposit liability', 'liability',
      '4100', 'Seller commission revenue', 'revenue',
      snapshot_row.deposit_minor_units, NULL
    );

    IF settlement_batch IS NULL THEN
      PERFORM set_config('app.tenant_id', COALESCE(previous_tenant_context, ''), true);
      RETURN EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = requested_tenant AND order_id = requested_order
           AND source_operation = 'commission_settlement'
      );
    END IF;

    INSERT INTO public.rinovyx_financial_outbox(
      tenant_id, order_id, event_type, idempotency_key, payload
    ) VALUES (
      requested_tenant, requested_order, 'commission_settled',
      'commission-settled:' || requested_order::text,
      jsonb_build_object(
        'batchId', settlement_batch,
        'currency', snapshot_row.currency_code,
        'amountMinorUnits', snapshot_row.deposit_minor_units,
        'policyVersion', snapshot_row.commission_policy_version
      )
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

    PERFORM set_config('app.tenant_id', COALESCE(previous_tenant_context, ''), true);
    RETURN true;
  END;
  $function$;
`);

exports.down = () => {
  throw new Error('Migration 127 is forward-only to preserve financial settlement tenant isolation.');
};
