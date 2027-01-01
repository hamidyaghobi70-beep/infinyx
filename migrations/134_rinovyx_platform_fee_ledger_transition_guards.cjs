exports.shorthands = undefined;

/**
 * Tightens the current platform-fee ledger transition guards.
 * This is forward-only: historical journal and ledger evidence is retained.
 */
exports.up = pgm => pgm.sql(`
  CREATE OR REPLACE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    refund_row record;
    settled boolean;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed','reconciliation_exception') THEN
      RETURN NEW;
    END IF;

    -- Serialize every accounting transition for an order. This prevents
    -- concurrent refund initiation/completion from bypassing the state checks.
    PERFORM 1 FROM public.orders
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting order does not exist'
        USING ERRCODE = '23503';
    END IF;

    SELECT currency_code, commission_policy_version, deposit_minor_units
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Accounting requires the immutable deposit order snapshot'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.event_type = 'reconciliation_exception' THEN
      INSERT INTO public.rinovyx_financial_settlement_holds(
        tenant_id, order_id, hold_code, source_ref
      ) VALUES (NEW.tenant_id, NEW.order_id, 'deposit_reconciliation', NEW.event_id::text)
      ON CONFLICT (tenant_id, order_id, hold_code, source_ref) DO NOTHING;
      RETURN NEW;
    END IF;

    IF snapshot_row.commission_policy_version = 'rinovyx-platform-service-fee-7-percent-v1' THEN
      IF NEW.event_type = 'deposit_verified' THEN
        IF NEW.amount_minor_units <> snapshot_row.deposit_minor_units THEN
          RAISE EXCEPTION 'Verified platform service-fee receipt must equal the immutable 7 percent snapshot'
            USING ERRCODE = '23514';
        END IF;
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'platform_fee_recognition',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '1100', 'Bank and payment clearing', 'asset',
          '4110', 'RINOVYX platform service fee revenue', 'revenue',
          NEW.amount_minor_units, NULL
        );
      ELSIF NEW.event_type = 'refund_initiated' THEN
        IF NEW.actor_type NOT IN ('admin', 'system') THEN
          RAISE EXCEPTION 'Platform-fee refund initiation requires an authorized platform approval'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.amount_minor_units <> snapshot_row.deposit_minor_units THEN
          RAISE EXCEPTION 'V1 platform service-fee refund must reverse the full 7 percent platform fee only'
            USING ERRCODE = '23514';
        END IF;
        SELECT EXISTS (
          SELECT 1 FROM public.rinovyx_financial_journal_batches
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND source_operation = 'platform_fee_recognition'
        ) INTO settled;
        IF NOT settled THEN
          RAISE EXCEPTION 'Platform-fee refund requires previously verified platform-fee revenue'
            USING ERRCODE = '23514';
        END IF;
        IF EXISTS (
          SELECT 1 FROM public.rinovyx_financial_journal_batches
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND source_operation IN ('platform_fee_refund_obligation','platform_fee_refund_completed')
        ) THEN
          RAISE EXCEPTION 'Platform-fee refund has already been initiated or completed'
            USING ERRCODE = '23505';
        END IF;
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'platform_fee_refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4191', 'RINOVYX platform service fee refunds', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, NULL
        );
      ELSIF NEW.event_type = 'refund_completed' THEN
        IF NEW.actor_type NOT IN ('admin', 'system') THEN
          RAISE EXCEPTION 'Platform-fee refund completion requires an authorized platform actor'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.amount_minor_units <> snapshot_row.deposit_minor_units THEN
          RAISE EXCEPTION 'V1 platform service-fee refund completion must match the full platform fee'
            USING ERRCODE = '23514';
        END IF;
        SELECT amount_minor_units, refund_reference
          INTO refund_row
          FROM public.rinovyx_deposit_ledger_events
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND event_type = 'refund_initiated'
         ORDER BY created_at DESC
         LIMIT 1
         FOR UPDATE;
        IF NOT FOUND
           OR refund_row.amount_minor_units <> NEW.amount_minor_units
           OR refund_row.refund_reference IS DISTINCT FROM NEW.refund_reference THEN
          RAISE EXCEPTION 'Refund completion must match a prior platform-approved refund obligation'
            USING ERRCODE = '23514';
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM public.rinovyx_financial_journal_batches
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND source_operation = 'platform_fee_refund_obligation'
        ) THEN
          RAISE EXCEPTION 'Refund completion requires an existing refund payable journal'
            USING ERRCODE = '23514';
        END IF;
        IF EXISTS (
          SELECT 1 FROM public.rinovyx_financial_journal_batches
           WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
             AND source_operation = 'platform_fee_refund_completed'
        ) THEN
          RAISE EXCEPTION 'Platform-fee refund has already been completed'
            USING ERRCODE = '23505';
        END IF;
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'platform_fee_refund_completed',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2200', 'Buyer refund payable', 'liability',
          '1100', 'Bank and payment clearing', 'asset',
          NEW.amount_minor_units, NULL
        );
      END IF;
      RETURN NEW;
    END IF;

    -- Preserve original accounting semantics for historical policy snapshots.
    IF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units, NULL
      );
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.amount_minor_units <> snapshot_row.deposit_minor_units THEN
        RAISE EXCEPTION 'V1 legacy refund accounting only supports a full deposit refund'
          USING ERRCODE = '23514';
      END IF;

      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;

      IF settled THEN
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units,
          (SELECT batch_id FROM public.rinovyx_financial_journal_batches
            WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
              AND source_operation = 'commission_settlement')
        );
      ELSE
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, NULL
        );
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'refund_completed',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '2200', 'Buyer refund payable', 'liability',
        '1100', 'Bank and payment clearing', 'asset',
        NEW.amount_minor_units, NULL
      );
    END IF;
    RETURN NEW;
  END;
  $function$;

  COMMENT ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() IS
    'Current V1 policy recognizes only the verified 7% platform service fee as immediate revenue. Refund initiation and completion are serialized and must match the full approved platform-fee obligation. Historical policy snapshots retain legacy accounting. Seller 93% is outside the RINOVYX ledger.';
`);

exports.down = () => {
  throw new Error('Migration 134 is forward-only to preserve immutable policy and financial journal evidence.');
};
