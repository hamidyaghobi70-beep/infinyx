exports.shorthands = undefined;

/**
 * Moves V1 deposit accounting to the founder-approved simple model.
 *
 * V7 deposits are recognized as RINOVYX revenue in the same transaction as
 * manual payment verification. A V7 refund requires seller confirmation that
 * the returned goods were received, followed by an authorized manual finance
 * record after the refund transfer has actually been made.
 *
 * Legacy policy snapshots retain their historical accounting path. No
 * historical journal or ledger rows are rewritten. No bank transfer is
 * initiated by this migration.
 */
exports.up = pgm => pgm.sql(`
  ALTER TABLE public.rinovyx_deposit_ledger_events
    DROP CONSTRAINT rinovyx_deposit_ledger_event_type_check;
  ALTER TABLE public.rinovyx_deposit_ledger_events
    ADD CONSTRAINT rinovyx_deposit_ledger_event_type_check
    CHECK (event_type IN (
      'payment_reported', 'deposit_verified', 'reconciliation_exception',
      'seller_accepted', 'seller_rejected', 'delivered', 'buyer_receipt_confirmed',
      'refund_initiated', 'refund_completed', 'platform_share_recognized',
      'seller_return_confirmed'
    ));

  ALTER TABLE public.rinovyx_deposit_ledger_events
    DROP CONSTRAINT rinovyx_deposit_ledger_event_shape_check;
  ALTER TABLE public.rinovyx_deposit_ledger_events
    ADD CONSTRAINT rinovyx_deposit_ledger_event_shape_check CHECK (
      (event_type IN ('payment_reported', 'deposit_verified', 'refund_initiated',
                      'refund_completed', 'platform_share_recognized')
        AND amount_minor_units IS NOT NULL)
      OR
      (event_type IN (
        'reconciliation_exception', 'seller_accepted', 'seller_rejected',
        'delivered', 'buyer_receipt_confirmed', 'seller_return_confirmed'
      ) AND amount_minor_units IS NULL)
    );

  CREATE UNIQUE INDEX rinovyx_deposit_one_seller_return_confirmation_per_order
    ON public.rinovyx_deposit_ledger_events (tenant_id, order_id)
    WHERE event_type = 'seller_return_confirmed';

  ALTER TABLE public.rinovyx_financial_journal_batches
    DROP CONSTRAINT rinovyx_financial_journal_batches_source_operation_check;
  ALTER TABLE public.rinovyx_financial_journal_batches
    ADD CONSTRAINT rinovyx_financial_journal_batches_source_operation_check
    CHECK (source_operation IN (
      'deposit_received', 'commission_settlement', 'refund_obligation',
      'refund_completed', 'commission_reversal',
      'deposit_revenue_recognized', 'deposit_revenue_refund'
    ));

  CREATE FUNCTION public.guard_rinovyx_immediate_deposit_return_events()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    existing_refund boolean;
  BEGIN
    SELECT deposit_minor_units, commission_policy_version
      INTO snapshot_row
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
    IF NOT FOUND OR snapshot_row.commission_policy_version <> 'rinovyx-buyer-deposit-immediate-revenue-v1' THEN
      RETURN NEW;
    END IF;

    IF NEW.event_type = 'seller_return_confirmed' THEN
      IF NEW.actor_type <> 'seller' OR NEW.actor_user_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id
         OR current_setting('app.user_id', true) IS DISTINCT FROM NEW.actor_user_id::text
         OR NOT EXISTS (
           SELECT 1 FROM public.tenant_memberships membership
            WHERE membership.tenant_id = NEW.tenant_id
              AND membership.internal_user_id = NEW.actor_user_id
              AND membership.status = 'active'
              AND membership.role IN ('owner', 'admin', 'manager')
         )
         OR NOT EXISTS (
           SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
            WHERE verified.tenant_id = NEW.tenant_id
              AND verified.order_id = NEW.order_id
              AND verified.event_type = 'deposit_verified'
              AND verified.amount_minor_units = snapshot_row.deposit_minor_units
         ) THEN
        RAISE EXCEPTION 'Seller return confirmation requires an authorized seller and verified deposit'
          USING ERRCODE = '42501';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.rinovyx_deposit_ledger_events prior
         WHERE prior.tenant_id = NEW.tenant_id AND prior.order_id = NEW.order_id
           AND prior.event_type IN ('refund_initiated', 'refund_completed')
      ) THEN
        RAISE EXCEPTION 'A deposit refund has already been started'
          USING ERRCODE = '23514';
      END IF;
    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF NEW.actor_type <> 'admin' OR NEW.actor_user_id IS NULL
         OR NEW.amount_minor_units <> snapshot_row.deposit_minor_units
         OR NOT EXISTS (
           SELECT 1 FROM public.rinovyx_deposit_ledger_events returned
            WHERE returned.tenant_id = NEW.tenant_id
              AND returned.order_id = NEW.order_id
              AND returned.event_type = 'seller_return_confirmed'
         ) THEN
        RAISE EXCEPTION 'V1 deposit refund requires seller-confirmed return and a full authorized refund'
          USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_deposit_ledger_events prior
         WHERE prior.tenant_id = NEW.tenant_id AND prior.order_id = NEW.order_id
           AND prior.event_type IN ('refund_initiated', 'refund_completed')
      ) INTO existing_refund;
      IF existing_refund THEN
        RAISE EXCEPTION 'V1 deposit refund is already recorded'
          USING ERRCODE = '23514';
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      IF NEW.actor_type <> 'admin' OR NEW.actor_user_id IS NULL
         OR NEW.amount_minor_units <> snapshot_row.deposit_minor_units
         OR NOT EXISTS (
           SELECT 1 FROM public.rinovyx_deposit_ledger_events initiated
            WHERE initiated.tenant_id = NEW.tenant_id
              AND initiated.order_id = NEW.order_id
              AND initiated.event_type = 'refund_initiated'
              AND initiated.refund_reference = NEW.refund_reference
              AND initiated.amount_minor_units = NEW.amount_minor_units
         ) THEN
        RAISE EXCEPTION 'V1 refund completion must match the full seller-confirmed refund'
          USING ERRCODE = '23514';
      END IF;
    ELSIF NEW.event_type = 'platform_share_recognized' THEN
      RAISE EXCEPTION 'Platform share recognition is obsolete for the immediate buyer-deposit model'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_immediate_deposit_return_event_guard
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_immediate_deposit_return_events();

  CREATE OR REPLACE FUNCTION public.rinovyx_post_deposit_ledger_accounting()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    snapshot_row record;
    settled boolean;
    revenue_recognized boolean;
    original_settlement_batch uuid;
  BEGIN
    IF NEW.event_type NOT IN ('deposit_verified','refund_initiated','refund_completed','reconciliation_exception') THEN
      RETURN NEW;
    END IF;

    SELECT currency_code, commission_policy_version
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

    ELSIF NEW.event_type = 'deposit_verified' THEN
      PERFORM public.rinovyx_post_financial_batch(
        NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_received',
        snapshot_row.currency_code, snapshot_row.commission_policy_version,
        '1100', 'Bank and payment clearing', 'asset',
        '2100', 'Buyer deposit liability', 'liability',
        NEW.amount_minor_units, NULL
      );
      IF snapshot_row.commission_policy_version = 'rinovyx-buyer-deposit-immediate-revenue-v1' THEN
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_revenue_recognized',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '2100', 'Buyer deposit liability', 'liability',
          '4110', 'RINOVYX buyer deposit revenue', 'revenue',
          NEW.amount_minor_units, NULL
        );
        INSERT INTO public.rinovyx_financial_outbox(
          tenant_id, order_id, event_type, idempotency_key, payload
        ) VALUES (
          NEW.tenant_id, NEW.order_id, 'buyer_deposit_revenue_recognized',
          'buyer-deposit-revenue-recognized:' || NEW.order_id::text,
          jsonb_build_object(
            'currency', snapshot_row.currency_code,
            'amountMinorUnits', NEW.amount_minor_units,
            'policyVersion', snapshot_row.commission_policy_version
          )
        ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
      END IF;

    ELSIF NEW.event_type = 'refund_initiated' THEN
      IF snapshot_row.commission_policy_version = 'rinovyx-buyer-deposit-immediate-revenue-v1'
         AND NEW.amount_minor_units <> (
           SELECT deposit_minor_units FROM public.rinovyx_deposit_order_snapshots
            WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         ) THEN
        RAISE EXCEPTION 'V7 deposit refunds must return the full 7 percent deposit'
          USING ERRCODE = '23514';
      END IF;

      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'commission_settlement'
      ) INTO settled;

      SELECT EXISTS (
        SELECT 1 FROM public.rinovyx_financial_journal_batches
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND source_operation = 'deposit_revenue_recognized'
      ) INTO revenue_recognized;

      IF revenue_recognized THEN
        PERFORM public.rinovyx_post_financial_batch(
          NEW.tenant_id, NEW.order_id, NEW.event_id, 'deposit_revenue_refund',
          snapshot_row.currency_code, snapshot_row.commission_policy_version,
          '4191', 'RINOVYX buyer deposit refunds', 'contra_revenue',
          '2200', 'Buyer refund payable', 'liability',
          NEW.amount_minor_units, NULL
        );
      ELSIF settled THEN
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

  ALTER FUNCTION public.rinovyx_try_settle_commission(text, uuid)
    RENAME TO rinovyx_try_settle_commission_legacy_v1;

  CREATE FUNCTION public.rinovyx_try_settle_commission(
    requested_tenant text,
    requested_order uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE policy_version text;
  BEGIN
    SELECT commission_policy_version INTO policy_version
      FROM public.rinovyx_deposit_order_snapshots
     WHERE tenant_id = requested_tenant AND order_id = requested_order;
    IF policy_version = 'rinovyx-buyer-deposit-immediate-revenue-v1' THEN
      RETURN false;
    END IF;
    RETURN public.rinovyx_try_settle_commission_legacy_v1(requested_tenant, requested_order);
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_confirm_seller_return(
    requested_tenant text,
    requested_order uuid,
    requested_actor uuid
  ) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    policy_version text;
    expected_amount bigint;
  BEGIN
    IF requested_actor IS NULL
       OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant
       OR current_setting('app.user_id', true) IS DISTINCT FROM requested_actor::text THEN
      RAISE EXCEPTION 'Seller return confirmation identity context mismatch'
        USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.tenant_memberships membership
       WHERE membership.tenant_id = requested_tenant
         AND membership.internal_user_id = requested_actor
         AND membership.status = 'active'
         AND membership.role IN ('owner', 'admin', 'manager')
    ) THEN
      RAISE EXCEPTION 'Only an active seller owner, admin or manager may confirm a returned order'
        USING ERRCODE = '42501';
    END IF;

    SELECT snapshot.commission_policy_version, snapshot.deposit_minor_units
      INTO policy_version, expected_amount
      FROM public.rinovyx_deposit_order_snapshots snapshot
      JOIN public.orders orders
        ON orders.tenant_id = snapshot.tenant_id AND orders.order_id = snapshot.order_id
     WHERE snapshot.tenant_id = requested_tenant
       AND snapshot.order_id = requested_order
       AND orders.order_origin = 'storefront'
       AND orders.status IN ('confirmed', 'fulfilled')
       AND orders.cancelled_at IS NULL
     FOR UPDATE OF orders;
    IF NOT FOUND OR policy_version <> 'rinovyx-buyer-deposit-immediate-revenue-v1' THEN
      RETURN 'not_eligible';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
       WHERE verified.tenant_id = requested_tenant
         AND verified.order_id = requested_order
         AND verified.event_type = 'deposit_verified'
         AND verified.amount_minor_units = expected_amount
    ) THEN
      RETURN 'not_eligible';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events returned
       WHERE returned.tenant_id = requested_tenant
         AND returned.order_id = requested_order
         AND returned.event_type = 'seller_return_confirmed'
    ) THEN
      RETURN 'already_confirmed';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refund
       WHERE refund.tenant_id = requested_tenant
         AND refund.order_id = requested_order
         AND refund.event_type IN ('refund_initiated', 'refund_completed')
    ) THEN
      RETURN 'not_eligible';
    END IF;

    INSERT INTO public.rinovyx_deposit_ledger_events(
      event_id, tenant_id, order_id, event_type, idempotency_key,
      actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), requested_tenant, requested_order,
      'seller_return_confirmed',
      'seller-return-confirmed:' || requested_order::text,
      'seller', requested_actor, clock_timestamp()
    );
    RETURN 'confirmed';
  END;
  $function$;

  CREATE FUNCTION public.platform_record_rinovyx_deposit_refund(
    requested_actor uuid,
    requested_order uuid,
    requested_refund_reference text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    target_tenant text;
    policy_version text;
    expected_amount bigint;
    target_currency text;
    previous_tenant_context text;
    matching_order_count integer;
  BEGIN
    IF requested_actor IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM requested_actor
       OR requested_refund_reference IS NULL
       OR requested_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = requested_actor AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.verify'
       ) THEN
      RAISE EXCEPTION 'Platform deposit refund permission denied'
        USING ERRCODE = '42501';
    END IF;

    SELECT count(*) INTO matching_order_count
      FROM public.rinovyx_deposit_order_snapshots snapshot
     WHERE snapshot.order_id = requested_order;
    IF matching_order_count <> 1 THEN
      RETURN jsonb_build_object('kind', 'not_found');
    END IF;

    SELECT snapshot.tenant_id, snapshot.commission_policy_version,
           snapshot.deposit_minor_units, snapshot.currency_code
      INTO target_tenant, policy_version, expected_amount, target_currency
      FROM public.rinovyx_deposit_order_snapshots snapshot
     WHERE snapshot.order_id = requested_order
     FOR UPDATE;
    IF NOT FOUND OR policy_version <> 'rinovyx-buyer-deposit-immediate-revenue-v1' THEN
      RETURN jsonb_build_object('kind', 'not_found');
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
       WHERE verified.tenant_id = target_tenant AND verified.order_id = requested_order
         AND verified.event_type = 'deposit_verified'
         AND verified.amount_minor_units = expected_amount
    ) OR NOT EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events returned
       WHERE returned.tenant_id = target_tenant AND returned.order_id = requested_order
         AND returned.event_type = 'seller_return_confirmed'
    ) THEN
      RETURN jsonb_build_object('kind', 'not_refundable');
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events refunded
       WHERE refunded.tenant_id = target_tenant AND refunded.order_id = requested_order
         AND refunded.event_type = 'refund_completed'
    ) THEN
      RETURN jsonb_build_object('kind', 'already_refunded');
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events pending
       WHERE pending.tenant_id = target_tenant AND pending.order_id = requested_order
         AND pending.event_type = 'refund_initiated'
    ) THEN
      RETURN jsonb_build_object('kind', 'refund_pending');
    END IF;

    previous_tenant_context := current_setting('app.tenant_id', true);
    PERFORM set_config('app.tenant_id', target_tenant, true);

    INSERT INTO public.rinovyx_deposit_ledger_events(
      event_id, tenant_id, order_id, event_type, idempotency_key,
      amount_minor_units, refund_reference, actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), target_tenant, requested_order, 'refund_initiated',
      'manual-deposit-refund-start:' || requested_order::text,
      expected_amount, requested_refund_reference, 'admin', requested_actor, clock_timestamp()
    );

    INSERT INTO public.rinovyx_deposit_ledger_events(
      event_id, tenant_id, order_id, event_type, idempotency_key,
      amount_minor_units, refund_reference, actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), target_tenant, requested_order, 'refund_completed',
      'manual-deposit-refund-done:' || requested_order::text,
      expected_amount, requested_refund_reference, 'admin', requested_actor, clock_timestamp()
    );

    INSERT INTO public.security_audit_events(
      event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
      resource_type, resource_id, reason_code, occurred_at
    ) VALUES (
      gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
      requested_actor, target_tenant, 'rinovyx.deposit_refund', requested_order::text,
      'manual_deposit_refund_recorded', clock_timestamp()
    );

    PERFORM set_config('app.tenant_id', COALESCE(previous_tenant_context, ''), true);
    RETURN jsonb_build_object('kind', 'recorded', 'currencyCode', target_currency,
                              'amountMinorUnits', expected_amount::text);
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.guard_rinovyx_immediate_deposit_return_events() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission(text, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_try_settle_commission_legacy_v1(text, uuid) FROM PUBLIC, rinovyx_financial_worker;
  REVOKE ALL ON FUNCTION public.rinovyx_confirm_seller_return(text, uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_record_rinovyx_deposit_refund(uuid, uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_confirm_seller_return(text, uuid, uuid) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_record_rinovyx_deposit_refund(uuid, uuid, text) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.rinovyx_try_settle_commission(text, uuid) TO rinovyx_financial_worker;

  COMMENT ON FUNCTION public.rinovyx_post_deposit_ledger_accounting() IS
    'V7: immediately recognizes the manually verified buyer deposit as RINOVYX revenue; a seller-confirmed actual return plus an authorized manual refund reverses revenue. Legacy policy snapshots retain their prior accounting path.';
  COMMENT ON FUNCTION public.rinovyx_try_settle_commission(text, uuid) IS
    'V7 deposits are not settled against seller commission. Legacy snapshots delegate to the historical settlement implementation.';
`);

exports.down = () => {
  throw new Error('Migration 150 is forward-only to preserve financial journal and seller-return evidence.');
};
