exports.shorthands = undefined;

/**
 * Publishes the current buyer-paid 7% RINOVYX service-fee policy and aligns
 * immutable journal posting with immediate platform revenue recognition.
 * Historical policy snapshots and journal batches retain their old treatment.
 */
exports.up = pgm => pgm.sql(`
  ALTER TABLE public.rinovyx_commission_category_rates
    DROP CONSTRAINT rinovyx_commission_category_code_check;
  ALTER TABLE public.rinovyx_commission_category_rates
    ADD CONSTRAINT rinovyx_commission_category_code_check CHECK (category_code IN (
      '*',
      'jewelry_accessories', 'apparel', 'bags_shoes', 'apparel_bags_shoes',
      'decor_handicrafts_art', 'cosmetics_personal_care', 'home_kitchen',
      'furniture_large_appliances', 'toys_children', 'books_stationery_cultural',
      'food_home_made', 'tools_equipment_parts', 'mobile_computer_electronics',
      'home_kitchen_decor', 'handicrafts_art', 'beauty_personal_care',
      'food_grocery', 'books_stationery'
    ));

  INSERT INTO public.rinovyx_commission_policy_versions
    (policy_version, title, terms_digest, effective_at)
  VALUES (
    'rinovyx-platform-service-fee-7-percent-v1',
    'RINOVYX V1 buyer-paid platform service fee — universal 7 percent',
    '4d407a8d52c51daa1da2f46faef8f528c0b647d55931a3b67f4611b8aedee1c9',
    '2026-12-31T17:00:00Z'
  );

  INSERT INTO public.rinovyx_commission_category_rates
    (policy_version, category_code, rate_bps)
  VALUES ('rinovyx-platform-service-fee-7-percent-v1', '*', 700);

  -- A wildcard rate applies to every current and future product category.
  -- Existing policy versions continue to use their exact category rows.
  DO $policy_functions$
  DECLARE
    definition text;
    function_signature regprocedure;
  BEGIN
    function_signature := 'public.rinovyx_submit_encrypted_deposit_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)'::regprocedure;
    SELECT pg_get_functiondef(function_signature) INTO definition;
    IF position('rate.category_code = p.category_code' IN definition) = 0 THEN
      RAISE EXCEPTION 'Encrypted order-intent rate lookup changed; refusing partial universal-policy rollout';
    END IF;
    definition := replace(
      definition,
      'rate.category_code = p.category_code',
      'rate.category_code IN (p.category_code, ''*'')'
    );
    EXECUTE definition;

    function_signature := 'public.rinovyx_quote_public_storefront_deposit(text,jsonb)'::regprocedure;
    SELECT pg_get_functiondef(function_signature) INTO definition;
    IF position('rate.category_code = p.category_code' IN definition) = 0 THEN
      RAISE EXCEPTION 'Public quote rate lookup changed; refusing partial universal-policy rollout';
    END IF;
    definition := replace(
      definition,
      'rate.category_code = p.category_code',
      'rate.category_code IN (p.category_code, ''*'')'
    );
    EXECUTE definition;
  END;
  $policy_functions$;

  ALTER TABLE public.rinovyx_financial_journal_batches
    DROP CONSTRAINT rinovyx_financial_journal_batches_source_operation_check;
  ALTER TABLE public.rinovyx_financial_journal_batches
    ADD CONSTRAINT rinovyx_financial_journal_batches_source_operation_check
    CHECK (source_operation IN (
      'deposit_received','commission_settlement','refund_obligation',
      'refund_completed','commission_reversal',
      'platform_fee_recognition','platform_fee_refund_obligation',
      'platform_fee_refund_completed'
    ));

  -- Serialize all refund events on the order row before the existing
  -- validation trigger runs. PostgreSQL fires same-timing triggers by name;
  -- the 00 prefix makes this lock run before rinovyx_deposit_ledger_event_validate.
  CREATE FUNCTION public.lock_rinovyx_deposit_refund_order()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF NEW.event_type IN ('refund_initiated', 'refund_completed') THEN
      PERFORM 1
        FROM public.orders order_row
       WHERE order_row.tenant_id = NEW.tenant_id
         AND order_row.order_id = NEW.order_id
       FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Refund event requires an existing order to serialize its financial state'
          USING ERRCODE = '23503';
      END IF;
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_00_platform_fee_refund_order_lock
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW
    WHEN (NEW.event_type IN ('refund_initiated', 'refund_completed'))
    EXECUTE FUNCTION public.lock_rinovyx_deposit_refund_order();

  REVOKE ALL ON FUNCTION public.lock_rinovyx_deposit_refund_order() FROM PUBLIC, infinyx_app;

  CREATE OR REPLACE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    original_settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed','reconciliation_exception') THEN
      RETURN NEW;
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
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'platform_fee_refund_obligation',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4191', 'RINOVYX platform service fee refunds', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, NULL
        );
      ELSIF NEW.event_type = 'refund_completed' THEN
        IF NEW.amount_minor_units <> snapshot_row.deposit_minor_units THEN
          RAISE EXCEPTION 'V1 platform service-fee refund completion must match the full platform fee'
            USING ERRCODE = '23514';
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

    -- Preserve the original accounting semantics for historical V1 snapshots.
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
        SELECT batch_id INTO original_settlement_batch
          FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement';
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'commission_reversal',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4190', 'Seller commission reversals', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, original_settlement_batch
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
    'Current V1 policy recognizes buyer-paid 7% platform service fee revenue immediately after verified receipt; valid refunds reverse only that platform fee. Historical policy snapshots retain legacy deposit-liability accounting. Seller 93% is outside the RINOVYX ledger.';
`);

exports.down = () => {
  throw new Error('Migration 133 is forward-only to preserve immutable policy and financial journal evidence.');
};
