exports.shorthands = undefined;

/**
 * Founder override 2026-12-23:
 * recognize RINOVYX's fixed seven percent platform commission immediately when the
 * deposit is actually received and manually verified. Delivery/2-hour
 * confirmation remains operational only. Full-deposit refunds use the
 * existing linked commission-reversal accounting path.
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
             OR (NEW.actor_type IN ('bank', 'system') AND (
               NEW.bank_transaction_id IS NULL
               OR NEW.bank_settled_at IS NULL
               OR NEW.bank_settled_at > clock_timestamp() + interval '5 minutes'
             ))
             OR (NEW.actor_type = 'admin' AND (
               NEW.bank_transaction_id IS NOT NULL OR NEW.bank_settled_at IS NOT NULL
             ))
             OR NEW.destination_account_ref IS DISTINCT FROM declaration_row.destination_account_ref
             OR upper(regexp_replace(NEW.transfer_reference, '[[:space:]-]', '', 'g'))
                IS DISTINCT FROM upper(regexp_replace(declaration_row.transfer_reference, '[[:space:]-]', '', 'g'))
             OR NOT EXISTS (
               SELECT 1 FROM public.rinovyx_deposit_ledger_events
                WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                  AND declaration_id = NEW.declaration_id AND event_type = 'payment_reported'
             ) THEN
            RAISE EXCEPTION 'Verified transfer does not reconcile to the buyer declaration' USING ERRCODE = '23514';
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
          -- The seven percent is platform revenue immediately after verified receipt.
          -- Delivery and buyer-response workflows do not gate recognition.
          PERFORM 1 FROM public.orders
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           FOR UPDATE;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'Platform share recognition requires an existing order' USING ERRCODE = '23514';
          END IF;
          SELECT occurred_at INTO verified_at
            FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND event_type = 'deposit_verified';
          IF NOT FOUND OR verified_at > NEW.occurred_at THEN
            RAISE EXCEPTION 'Platform share recognition requires previously verified receipt' USING ERRCODE = '23514';
          END IF;
          IF EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events
             WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
               AND event_type = 'platform_share_recognized'
          ) THEN
            RAISE EXCEPTION 'Platform share revenue may be recognized only once' USING ERRCODE = '23514';
          END IF;
          IF NEW.amount_minor_units <> expected_amount THEN
            RAISE EXCEPTION 'Platform share must equal the fixed seven percent deposit amount' USING ERRCODE = '23514';
          END IF;
        END IF;
  
        RETURN NEW;
      END;
      $function$;

CREATE OR REPLACE FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $function$
BEGIN
  IF NEW.event_type <> 'platform_share_recognized' THEN
    RETURN NEW;
  END IF;
  -- The deposit-ledger validator above proves prior verified receipt and
  -- exact seven percent amount. No delivery workflow is a revenue-recognition gate.
  RETURN NEW;
END;
$function$;

CREATE FUNCTION public.rinovyx_recognize_platform_share_on_verified_deposit()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $function$
DECLARE
  snapshot_row record;
BEGIN
  IF NEW.event_type <> 'deposit_verified' THEN
    RETURN NEW;
  END IF;

  SELECT deposit_minor_units
    INTO snapshot_row
    FROM public.rinovyx_deposit_order_snapshots
   WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
  IF NOT FOUND OR snapshot_row.deposit_minor_units <> NEW.amount_minor_units THEN
    RAISE EXCEPTION 'Verified deposit must match immutable seven percent order snapshot'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.rinovyx_deposit_ledger_events(
    event_id, tenant_id, order_id, event_type, idempotency_key,
    amount_minor_units, actor_type, occurred_at
  ) VALUES (
    gen_random_uuid(), NEW.tenant_id, NEW.order_id, 'platform_share_recognized',
    'platform-share-recognized:' || NEW.order_id::text,
    NEW.amount_minor_units, 'system', NEW.occurred_at
  );

  RETURN NEW;
END;
$function$;

CREATE TRIGGER zz_rinovyx_platform_share_on_verified_deposit
  AFTER INSERT ON public.rinovyx_deposit_ledger_events
  FOR EACH ROW
  WHEN (NEW.event_type = 'deposit_verified')
  EXECUTE FUNCTION public.rinovyx_recognize_platform_share_on_verified_deposit();

CREATE FUNCTION public.rinovyx_post_immediate_platform_commission()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $function$
DECLARE
  snapshot_row record;
  verified_amount bigint;
  settlement_batch uuid;
BEGIN
  IF NEW.event_type <> 'platform_share_recognized' THEN
    RETURN NEW;
  END IF;

  SELECT deposit_minor_units, currency_code, commission_policy_version
    INTO snapshot_row
    FROM public.rinovyx_deposit_order_snapshots
   WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Immediate platform commission requires an immutable order snapshot'
      USING ERRCODE = '23514';
  END IF;
  SELECT amount_minor_units INTO verified_amount
    FROM public.rinovyx_deposit_ledger_events
   WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
     AND event_type = 'deposit_verified';

  IF NOT FOUND OR snapshot_row.deposit_minor_units <> verified_amount
     OR NEW.amount_minor_units <> verified_amount THEN
    RAISE EXCEPTION 'Immediate platform commission requires the exact verified deposit snapshot'
      USING ERRCODE = '23514';
  END IF;

  settlement_batch := public.rinovyx_post_financial_batch(
    NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_settlement',
    snapshot_row.currency_code, snapshot_row.commission_policy_version,
    '2100', 'Buyer deposit liability', 'liability',
    '4110', 'RINOVYX platform commission revenue', 'revenue',
    NEW.amount_minor_units, NULL
  );

  IF settlement_batch IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.rinovyx_financial_journal_batches
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       AND source_operation = 'commission_settlement'
  ) THEN
    RAISE EXCEPTION 'Immediate platform commission journal could not be posted'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.rinovyx_financial_outbox(
    tenant_id, order_id, event_type, idempotency_key, payload
  ) VALUES (
    NEW.tenant_id, NEW.order_id, 'commission_settled',
    'commission-settled:' || NEW.order_id::text,
    jsonb_build_object(
      'batchId', settlement_batch,
      'currency', snapshot_row.currency_code,
      'amountMinorUnits', NEW.amount_minor_units,
      'policyVersion', snapshot_row.commission_policy_version,
      'recognition', 'deposit_received'
    )
  ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;

  RETURN NEW;
END;
$function$;

CREATE TRIGGER zzz_rinovyx_immediate_platform_commission_accounting
  AFTER INSERT ON public.rinovyx_deposit_ledger_events
  FOR EACH ROW
  WHEN (NEW.event_type = 'platform_share_recognized')
  EXECUTE FUNCTION public.rinovyx_post_immediate_platform_commission();

-- The historical two-hour worker remains wired for operational compatibility.
-- It may observe the already-posted journal, but it must never create a new
-- recognition event or journal from delivery/timeout state.
CREATE OR REPLACE FUNCTION public.rinovyx_try_settle_commission(
  requested_tenant text,
  requested_order uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $function$
DECLARE
  previous_tenant_context text;
BEGIN
  IF requested_tenant IS NULL OR btrim(requested_tenant) = '' OR requested_order IS NULL THEN
    RETURN false;
  END IF;

  previous_tenant_context := current_setting('app.tenant_id', true);
  PERFORM set_config('app.tenant_id', requested_tenant, true);
  PERFORM 1
    FROM public.orders
   WHERE tenant_id = requested_tenant
     AND order_id = requested_order
   FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM set_config('app.tenant_id', COALESCE(previous_tenant_context, ''), true);
    RETURN false;
  END IF;

  PERFORM set_config('app.tenant_id', COALESCE(previous_tenant_context, ''), true);
  RETURN EXISTS (
    SELECT 1
      FROM public.rinovyx_financial_journal_batches
     WHERE tenant_id = requested_tenant
       AND order_id = requested_order
       AND source_operation = 'commission_settlement'
  );
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('app.tenant_id', COALESCE(previous_tenant_context, ''), true);
  RAISE;
END;
$function$;

COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text, uuid) IS
  'Compatibility-only lookup: returns whether immediate deposit-receipt recognition already posted; delivery and timeout never create revenue.';

REVOKE ALL ON FUNCTION public.rinovyx_recognize_platform_share_on_verified_deposit() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rinovyx_post_immediate_platform_commission() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text, uuid) FROM PUBLIC, infinyx_app, rinovyx_financial_worker;
REVOKE ALL ON FUNCTION public.rinovyx_process_pending_commission_settlements(integer) FROM PUBLIC, infinyx_app, rinovyx_financial_worker;

COMMENT ON FUNCTION public.rinovyx_recognize_platform_share_on_verified_deposit() IS
  'Creates the immutable platform-share event immediately after a manually verified seven percent deposit.';
COMMENT ON FUNCTION public.rinovyx_post_immediate_platform_commission() IS
  'Posts the balanced commission revenue journal immediately on verified deposit receipt; delivery is not a recognition gate.';
`);

exports.down = () => {
  throw new Error('Migration 156 is forward-only to preserve immutable financial recognition evidence.');
};
