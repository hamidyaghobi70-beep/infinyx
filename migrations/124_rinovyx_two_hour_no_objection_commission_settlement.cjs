exports.shorthands = undefined;

/**
 * Implements the approved two-hour no-objection commission settlement.
 * Auto-confirmation is operational only: it does not write buyer receipt evidence
 * or waive statutory remedies. Settlement requires a verified deposit, seller
 * acceptance, delivery, no open case/refund/hold, and an elapsed deadline.
 */
exports.up = pgm => pgm.sql(`
CREATE OR REPLACE FUNCTION public.validate_rinovyx_deposit_ledger_event()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public
      SET row_security = off
      AS $function$
      DECLARE
        expected_amount bigint;
        declaration_row record;
        verified_at timestamptz;
        seller_accepted_at timestamptz;
        delivered_at timestamptz;
        buyer_received_at timestamptz;
        initiated_amount bigint;
        completed_amount bigint;
        matching_refund record;
        expected_share bigint;
      BEGIN
        IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
          RAISE EXCEPTION 'Deposit ledger tenant context mismatch' USING ERRCODE = '42501';
        END IF;
        IF (NEW.event_type = 'payment_reported' AND NEW.actor_type <> 'buyer')
           OR (NEW.event_type = 'deposit_verified' AND NEW.actor_type NOT IN ('bank', 'admin', 'system'))
           OR (NEW.event_type IN ('seller_accepted', 'seller_rejected') AND NEW.actor_type <> 'seller')
           OR (NEW.event_type = 'delivered' AND NEW.actor_type NOT IN ('seller', 'buyer', 'system'))
           OR (NEW.event_type = 'buyer_receipt_confirmed' AND NEW.actor_type <> 'buyer')
           OR (NEW.event_type = 'reconciliation_exception' AND NEW.actor_type NOT IN ('bank', 'admin', 'system'))
           OR (NEW.event_type = 'refund_initiated' AND NEW.actor_type NOT IN ('buyer', 'admin', 'system'))
           OR (NEW.event_type = 'refund_completed' AND NEW.actor_type NOT IN ('bank', 'admin', 'system'))
           OR (NEW.event_type = 'platform_share_recognized' AND NEW.actor_type NOT IN ('admin', 'system')) THEN
          RAISE EXCEPTION 'Deposit ledger actor type is not permitted for this event' USING ERRCODE = '42501';
        END IF;
        SELECT deposit_minor_units INTO expected_amount
          FROM public.rinovyx_deposit_order_snapshots
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Deposit ledger event requires an immutable order deposit snapshot' USING ERRCODE = '23514';
        END IF;
  
        IF NEW.event_type IN ('payment_reported', 'deposit_verified', 'reconciliation_exception') THEN
          SELECT amount_minor_units, destination_account_ref, transfer_reference
            INTO declaration_row
            FROM public.rinovyx_deposit_payment_declarations
           WHERE declaration_id = NEW.declaration_id
             AND tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'Deposit ledger declaration does not belong to this order' USING ERRCODE = '23514';
          END IF;
          IF NEW.event_type IN ('payment_reported', 'deposit_verified')
             AND (NEW.amount_minor_units <> declaration_row.amount_minor_units
               OR NEW.destination_account_ref IS DISTINCT FROM declaration_row.destination_account_ref
               OR upper(regexp_replace(NEW.transfer_reference, '[[:space:]-]', '', 'g'))
                  IS DISTINCT FROM upper(regexp_replace(declaration_row.transfer_reference, '[[:space:]-]', '', 'g'))) THEN
            RAISE EXCEPTION 'Deposit ledger declaration fields differ from the recorded transfer declaration' USING ERRCODE = '23514';
          END IF;
        END IF;
  
        IF NEW.event_type = 'reconciliation_exception' AND NOT EXISTS (
          SELECT 1 FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND declaration_id = NEW.declaration_id AND event_type = 'payment_reported'
        ) THEN
          RAISE EXCEPTION 'Reconciliation exception requires a buyer payment report' USING ERRCODE = '23514';
        ELSIF NEW.event_type = 'payment_reported' THEN
          IF NEW.amount_minor_units <> expected_amount
             OR EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
                         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                           AND event_type = 'deposit_verified') THEN
            RAISE EXCEPTION 'Payment report is inconsistent with the deposit snapshot' USING ERRCODE = '23514';
          END IF;
        ELSIF NEW.event_type = 'deposit_verified' THEN
          IF NEW.amount_minor_units <> expected_amount
             OR NEW.bank_transaction_id IS NULL
             OR NEW.bank_settled_at IS NULL
             OR NEW.bank_settled_at > clock_timestamp() + interval '5 minutes'
             OR NEW.destination_account_ref IS DISTINCT FROM declaration_row.destination_account_ref
             OR upper(regexp_replace(NEW.transfer_reference, '[[:space:]-]', '', 'g'))
                IS DISTINCT FROM upper(regexp_replace(declaration_row.transfer_reference, '[[:space:]-]', '', 'g'))
             OR NOT EXISTS (
               SELECT 1 FROM public.rinovyx_deposit_ledger_events
                WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                  AND declaration_id = NEW.declaration_id AND event_type = 'payment_reported'
             ) THEN
            RAISE EXCEPTION 'Bank-observed transfer does not reconcile to the buyer declaration' USING ERRCODE = '23514';
          END IF;
        ELSIF NEW.event_type = 'seller_accepted' THEN
          SELECT occurred_at INTO verified_at
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'deposit_verified';
          IF NOT FOUND OR EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'seller_rejected'
          ) THEN
            RAISE EXCEPTION 'Seller acceptance requires a verified deposit and an open order' USING ERRCODE = '23514';
          END IF;
        ELSIF NEW.event_type = 'seller_rejected' THEN
          IF NOT EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'deposit_verified'
          ) OR EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type IN ('seller_accepted', 'seller_rejected')
          ) THEN
            RAISE EXCEPTION 'Seller rejection requires a verified, not-yet-accepted order' USING ERRCODE = '23514';
          END IF;
        ELSIF NEW.event_type = 'delivered' THEN
          SELECT occurred_at INTO seller_accepted_at
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'seller_accepted';
          IF NOT FOUND OR EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'delivered'
          ) OR EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'seller_rejected'
          ) OR (
            SELECT COALESCE(sum(amount_minor_units), 0)
              FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'refund_completed'
          ) >= expected_amount OR EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events initiated
             WHERE initiated.tenant_id = NEW.tenant_id
               AND initiated.order_id = NEW.order_id
               AND initiated.event_type = 'refund_initiated'
               AND NOT EXISTS (
                 SELECT 1 FROM public.rinovyx_deposit_ledger_events completed
                  WHERE completed.tenant_id = initiated.tenant_id
                    AND completed.order_id = initiated.order_id
                    AND completed.event_type = 'refund_completed'
                    AND completed.refund_reference = initiated.refund_reference
               )
          ) THEN
            RAISE EXCEPTION 'Delivery requires an active seller-accepted order with a refundable deposit balance' USING ERRCODE = '23514';
          END IF;
        ELSIF NEW.event_type = 'refund_initiated' THEN
          -- A post-settlement refund is permitted only as a full-deposit reversal.
          -- Migration 121 posts the linked commission reversal journal atomically
          -- from the AFTER INSERT accounting trigger; partial refunds remain blocked.
          IF (
            EXISTS (
              SELECT 1 FROM public.rinovyx_deposit_ledger_events
               WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                 AND event_type = 'platform_share_recognized'
            )
            OR EXISTS (
              SELECT 1 FROM public.rinovyx_financial_journal_batches
               WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                 AND source_operation = 'commission_settlement'
            )
          ) AND NEW.amount_minor_units <> expected_amount THEN
            RAISE EXCEPTION 'Post-settlement refunds must reverse the full deposit and commission'
              USING ERRCODE = '23514';
          END IF;
          IF NOT EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'deposit_verified'
          ) OR EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'refund_initiated'
               AND refund_reference = NEW.refund_reference
          ) THEN
            RAISE EXCEPTION 'Refund requires a verified deposit and a new refund reference' USING ERRCODE = '23514';
          END IF;
          SELECT COALESCE(sum(amount_minor_units), 0) INTO initiated_amount
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'refund_initiated';
          SELECT COALESCE(sum(amount_minor_units), 0) INTO completed_amount
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'refund_completed';
          IF NEW.amount_minor_units::numeric >
             expected_amount::numeric - initiated_amount::numeric THEN
            RAISE EXCEPTION 'Refund amount exceeds the remaining deposit balance' USING ERRCODE = '23514';
          END IF;
        ELSIF NEW.event_type = 'refund_completed' THEN
          SELECT amount_minor_units INTO initiated_amount
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'refund_initiated'
             AND refund_reference = NEW.refund_reference;
          IF NOT FOUND OR initiated_amount <> NEW.amount_minor_units
             OR EXISTS (
               SELECT 1 FROM public.rinovyx_deposit_ledger_events
                WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                  AND event_type = 'refund_completed'
                  AND refund_reference = NEW.refund_reference
             ) THEN
            RAISE EXCEPTION 'Refund completion must match one pending refund exactly' USING ERRCODE = '23514';
          END IF;
        ELSIF NEW.event_type = 'buyer_receipt_confirmed' THEN
          SELECT occurred_at INTO delivered_at
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'delivered';
          IF NOT FOUND OR NEW.occurred_at < delivered_at OR EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'buyer_receipt_confirmed'
          ) THEN
            RAISE EXCEPTION 'Buyer receipt confirmation requires a delivered order and may be recorded only once' USING ERRCODE = '23514';
          END IF;
        ELSIF NEW.event_type = 'platform_share_recognized' THEN
          -- Serialize recognition with buyer case creation, which takes FOR SHARE
          -- on the same order row before inserting an open case.
          PERFORM 1 FROM public.orders
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           FOR UPDATE;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'Platform share recognition requires an existing order' USING ERRCODE = '23514';
          END IF;
          IF NOT EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'buyer_receipt_confirmed'
          ) AND NOT EXISTS (
            SELECT 1 FROM public.rinovyx_delivery_confirmation_workflows workflow
             WHERE workflow.tenant_id = NEW.tenant_id
               AND workflow.order_id = NEW.order_id
               AND workflow.state = 'auto_confirmed'
               AND workflow.deadline_at <= NEW.occurred_at
          ) THEN
            RAISE EXCEPTION 'Platform share recognition requires explicit buyer confirmation or an elapsed two-hour no-objection deadline' USING ERRCODE = '23514';
          END IF;
          SELECT occurred_at INTO delivered_at
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'delivered';
          SELECT occurred_at INTO buyer_received_at
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'buyer_receipt_confirmed';
          IF (buyer_received_at IS NULL AND NOT EXISTS (
            SELECT 1 FROM public.rinovyx_delivery_confirmation_workflows workflow
             WHERE workflow.tenant_id = NEW.tenant_id
               AND workflow.order_id = NEW.order_id
               AND workflow.state = 'auto_confirmed'
               AND workflow.deadline_at <= NEW.occurred_at
          )) OR (buyer_received_at IS NOT NULL AND NEW.occurred_at < buyer_received_at) OR EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'platform_share_recognized'
          ) OR EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'refund_initiated'
               AND NOT EXISTS (
                 SELECT 1 FROM public.rinovyx_deposit_ledger_events completed
                  WHERE completed.tenant_id = NEW.tenant_id
                    AND completed.order_id = NEW.order_id
                    AND completed.event_type = 'refund_completed'
                    AND completed.refund_reference = rinovyx_deposit_ledger_events.refund_reference
               )
          ) OR EXISTS (
            SELECT 1 FROM public.rinovyx_public_order_cases buyer_case
             WHERE buyer_case.tenant_id = NEW.tenant_id
               AND buyer_case.order_id = NEW.order_id
               AND buyer_case.state IN ('open', 'responded')
          ) THEN
            RAISE EXCEPTION 'Platform share recognition requires buyer-confirmed delivery, no pending refund, and no open buyer case' USING ERRCODE = '23514';
          END IF;
          SELECT COALESCE(sum(amount_minor_units), 0) INTO completed_amount
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'refund_completed';
          expected_share := expected_amount - completed_amount;
          IF expected_share < 1 OR NEW.amount_minor_units <> expected_share THEN
            RAISE EXCEPTION 'Platform share must equal the delivered deposit less completed refunds' USING ERRCODE = '23514';
          END IF;
        END IF;
  
        RETURN NEW;
      END;
      $function$;

CREATE OR REPLACE FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public SET row_security = off
AS $function$
DECLARE workflow_state text; workflow_deadline timestamptz; target_order_origin text;
BEGIN
  IF NEW.event_type <> 'platform_share_recognized' THEN RETURN NEW; END IF;
  SELECT order_origin INTO target_order_origin FROM public.orders
   WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id FOR UPDATE;
  IF NOT FOUND OR target_order_origin <> 'storefront' THEN RETURN NEW; END IF;
  SELECT state, deadline_at INTO workflow_state, workflow_deadline
    FROM public.rinovyx_delivery_confirmation_workflows
   WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id FOR UPDATE;
  IF workflow_state IS DISTINCT FROM 'buyer_confirmed'
     AND NOT (workflow_state = 'auto_confirmed' AND workflow_deadline <= NEW.occurred_at) THEN
    RAISE EXCEPTION 'Platform share requires buyer confirmation or an elapsed two-hour no-objection deadline' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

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

    RETURN true;
  END;
  $function$;
`);

exports.down = () => {
  throw new Error('Migration 124 is forward-only to preserve financial settlement and buyer-response evidence.');
};
