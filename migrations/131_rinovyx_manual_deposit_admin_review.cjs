exports.shorthands = undefined;

/**
 * Completes the V1 manual card-to-card deposit review path.
 * Bank/provider evidence remains supported for future versions; V1 admin
 * approval is explicitly recorded without fabricated bank transaction fields.
 */
exports.up = pgm => pgm.sql(`
  ALTER TABLE public.rinovyx_deposit_ledger_events
    DROP CONSTRAINT rinovyx_deposit_ledger_bank_evidence_shape_check;
  ALTER TABLE public.rinovyx_deposit_ledger_events
    ADD CONSTRAINT rinovyx_deposit_ledger_bank_evidence_shape_check CHECK (
      (
        event_type = 'deposit_verified'
        AND destination_account_ref IS NOT NULL
        AND transfer_reference IS NOT NULL
        AND (
          (actor_type = 'admin' AND bank_transaction_id IS NULL AND bank_settled_at IS NULL)
          OR
          (actor_type IN ('bank', 'system') AND bank_transaction_id IS NOT NULL AND bank_settled_at IS NOT NULL)
        )
      )
      OR
      (event_type <> 'deposit_verified' AND bank_transaction_id IS NULL AND bank_settled_at IS NULL)
    );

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

  CREATE TABLE public.rinovyx_deposit_declaration_reviews (
    review_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    declaration_id uuid NOT NULL REFERENCES public.rinovyx_deposit_payment_declarations(declaration_id) ON DELETE RESTRICT,
    decision varchar(16) NOT NULL CHECK (decision = 'rejected'),
    reason varchar(500) NOT NULL CHECK (length(btrim(reason)) > 0),
    reviewer_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_deposit_declaration_review_order_fk
      FOREIGN KEY (tenant_id, order_id) REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
    CONSTRAINT rinovyx_deposit_declaration_review_unique UNIQUE (declaration_id)
  );
CREATE OR REPLACE FUNCTION public.rinovyx_submit_buyer_deposit_payment_declaration(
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
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,96}
  ALTER TABLE public.rinovyx_deposit_declaration_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_deposit_declaration_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_deposit_declaration_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_payment_declarations,
                  public.rinovyx_deposit_ledger_events,
                  public.rinovyx_deposit_order_snapshots,
                  public.orders,
                  public.platform_staff_accounts,
                  public.user_account_security,
                  public.platform_staff_role_assignments,
                  public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  AS $function$
  BEGIN
    RAISE EXCEPTION 'Deposit declaration review history is append-only';
  END;
  $function$;
  CREATE TRIGGER rinovyx_deposit_declaration_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_deposit_declaration_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation();

  CREATE FUNCTION public.platform_list_deposit_payment_declarations(
    p_actor_user_id uuid,
    p_limit integer DEFAULT 100
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.read'
       ) THEN
      RAISE EXCEPTION 'Platform deposit declaration read denied' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(item ORDER BY declared_at ASC), '[]'::jsonb)
      INTO result
      FROM (
        SELECT jsonb_build_object(
          'declarationId', declaration.declaration_id,
          'tenantId', declaration.tenant_id,
          'orderId', declaration.order_id,
          'amountMinorUnits', declaration.amount_minor_units::text,
          'currencyCode', snapshot.currency_code,
          'transferReference', declaration.transfer_reference,
          'destinationAccountRef', declaration.destination_account_ref,
          'declaredAt', declaration.declared_at,
          'state', CASE
            WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
              WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified') THEN 'verified'
            WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
              WHERE review.declaration_id = declaration.declaration_id) THEN 'rejected'
            ELSE 'submitted'
          END
        ) AS item, declaration.declared_at
        FROM public.rinovyx_deposit_payment_declarations declaration
        JOIN public.rinovyx_deposit_order_snapshots snapshot
          ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
        WHERE EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events reported
          WHERE reported.declaration_id = declaration.declaration_id AND reported.event_type = 'payment_reported')
          AND NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
            WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified')
          AND NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
            WHERE review.declaration_id = declaration.declaration_id)
        ORDER BY declaration.declared_at ASC
        LIMIT p_limit
      ) pending;

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, NULL, 'rinovyx.deposit_payment.queue', 'queue',
       'manual_deposit_queue_read', clock_timestamp());

    RETURN result;
  END;
  $function$;

  CREATE FUNCTION public.platform_get_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.read'
       ) THEN
      RAISE EXCEPTION 'Platform deposit declaration read denied' USING ERRCODE = '42501';
    END IF;

    SELECT jsonb_build_object(
      'declarationId', declaration.declaration_id,
      'tenantId', declaration.tenant_id,
      'orderId', declaration.order_id,
      'amountMinorUnits', declaration.amount_minor_units::text,
      'currencyCode', snapshot.currency_code,
      'transferReference', declaration.transfer_reference,
      'destinationAccountRef', declaration.destination_account_ref,
      'declaredAt', declaration.declared_at,
      'state', CASE
        WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
          WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified') THEN 'verified'
        WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
          WHERE review.declaration_id = declaration.declaration_id) THEN 'rejected'
        ELSE 'submitted'
      END,
      'rejectionReason', (SELECT review.reason FROM public.rinovyx_deposit_declaration_reviews review
        WHERE review.declaration_id = declaration.declaration_id)
    ) INTO result
    FROM public.rinovyx_deposit_payment_declarations declaration
    JOIN public.rinovyx_deposit_order_snapshots snapshot
      ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
    WHERE declaration.declaration_id = p_declaration_id;

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, NULL, 'rinovyx.deposit_payment.detail', p_declaration_id::text,
       'manual_deposit_detail_read', clock_timestamp());

    RETURN result;
  END;
  $function$;

  CREATE FUNCTION public.platform_verify_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE declaration_row record; existing_verified boolean;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.verify'
       ) THEN
      RAISE EXCEPTION 'Platform deposit verification denied' USING ERRCODE = '42501';
    END IF;

    SELECT declaration.declaration_id, declaration.tenant_id, declaration.order_id,
           declaration.amount_minor_units, declaration.destination_account_ref,
           declaration.transfer_reference, snapshot.deposit_minor_units
      INTO declaration_row
      FROM public.rinovyx_deposit_payment_declarations declaration
      JOIN public.rinovyx_deposit_order_snapshots snapshot
        ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
     WHERE declaration.declaration_id = p_declaration_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind', 'not_found'); END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = declaration_row.tenant_id AND order_id = declaration_row.order_id
     FOR UPDATE;
    PERFORM set_config('app.tenant_id', declaration_row.tenant_id, true);

    SELECT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE tenant_id = declaration_row.tenant_id AND order_id = declaration_row.order_id
        AND event_type = 'deposit_verified')
      INTO existing_verified;
    IF existing_verified THEN RETURN jsonb_build_object('kind', 'already_verified'); END IF;
    IF declaration_row.amount_minor_units <> declaration_row.deposit_minor_units
       OR NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
         WHERE declaration_id = p_declaration_id AND event_type = 'payment_reported')
       OR EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews
         WHERE declaration_id = p_declaration_id) THEN
      RETURN jsonb_build_object('kind', 'not_verifiable');
    END IF;

    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
      amount_minor_units, destination_account_ref, transfer_reference,
      actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), declaration_row.tenant_id, declaration_row.order_id,
      declaration_row.declaration_id, 'deposit_verified',
      'admin-deposit-verified:' || declaration_row.declaration_id::text,
      declaration_row.amount_minor_units, declaration_row.destination_account_ref,
      declaration_row.transfer_reference, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, declaration_row.tenant_id, 'rinovyx.deposit_payment', p_declaration_id::text,
       'manual_deposit_verified', clock_timestamp());

    RETURN jsonb_build_object('kind', 'verified');
  END;
  $function$;

  CREATE FUNCTION public.platform_reject_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid,
    p_reason text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE declaration_row record;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_reason IS NULL OR length(btrim(p_reason)) < 1 OR length(p_reason) > 500
       OR p_reason ~ '[[:cntrl:]]'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.reject'
       ) THEN
      RAISE EXCEPTION 'Platform deposit rejection denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT declaration.declaration_id, declaration.tenant_id, declaration.order_id
      INTO declaration_row
      FROM public.rinovyx_deposit_payment_declarations declaration
     WHERE declaration.declaration_id = p_declaration_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind', 'not_found'); END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = declaration_row.tenant_id AND order_id = declaration_row.order_id
     FOR UPDATE;
    PERFORM set_config('app.tenant_id', declaration_row.tenant_id, true);

    IF EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'deposit_verified') THEN
      RETURN jsonb_build_object('kind', 'not_rejectable');
    END IF;
    IF EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews
      WHERE declaration_id = p_declaration_id) THEN
      RETURN jsonb_build_object('kind', 'already_rejected');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'payment_reported') THEN
      RETURN jsonb_build_object('kind', 'not_rejectable');
    END IF;

    INSERT INTO public.rinovyx_deposit_declaration_reviews (
      tenant_id, order_id, declaration_id, decision, reason, reviewer_user_id
    ) VALUES (
      declaration_row.tenant_id, declaration_row.order_id, declaration_row.declaration_id,
      'rejected', btrim(p_reason), p_actor_user_id
    );
    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, declaration_row.tenant_id, 'rinovyx.deposit_payment', p_declaration_id::text,
       'manual_deposit_rejected', clock_timestamp());

    RETURN jsonb_build_object('kind', 'rejected');
  END;
  $function$;

  ALTER FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 131 is forward-only to preserve manual deposit review and audit evidence.');
};

       OR requested_destination_account_ref IS NULL
       OR requested_destination_account_ref !~ '^[A-Za-z0-9._:-]{3,64}
  ALTER TABLE public.rinovyx_deposit_declaration_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_deposit_declaration_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_deposit_declaration_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_payment_declarations,
                  public.rinovyx_deposit_ledger_events,
                  public.rinovyx_deposit_order_snapshots,
                  public.orders,
                  public.platform_staff_accounts,
                  public.user_account_security,
                  public.platform_staff_role_assignments,
                  public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  AS $function$
  BEGIN
    RAISE EXCEPTION 'Deposit declaration review history is append-only';
  END;
  $function$;
  CREATE TRIGGER rinovyx_deposit_declaration_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_deposit_declaration_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation();

  CREATE FUNCTION public.platform_list_deposit_payment_declarations(
    p_actor_user_id uuid,
    p_limit integer DEFAULT 100
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.read'
       ) THEN
      RAISE EXCEPTION 'Platform deposit declaration read denied' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(item ORDER BY declared_at ASC), '[]'::jsonb)
      INTO result
      FROM (
        SELECT jsonb_build_object(
          'declarationId', declaration.declaration_id,
          'tenantId', declaration.tenant_id,
          'orderId', declaration.order_id,
          'amountMinorUnits', declaration.amount_minor_units::text,
          'currencyCode', snapshot.currency_code,
          'transferReference', declaration.transfer_reference,
          'destinationAccountRef', declaration.destination_account_ref,
          'declaredAt', declaration.declared_at,
          'state', CASE
            WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
              WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified') THEN 'verified'
            WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
              WHERE review.declaration_id = declaration.declaration_id) THEN 'rejected'
            ELSE 'submitted'
          END
        ) AS item, declaration.declared_at
        FROM public.rinovyx_deposit_payment_declarations declaration
        JOIN public.rinovyx_deposit_order_snapshots snapshot
          ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
        WHERE EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events reported
          WHERE reported.declaration_id = declaration.declaration_id AND reported.event_type = 'payment_reported')
          AND NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
            WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified')
          AND NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
            WHERE review.declaration_id = declaration.declaration_id)
        ORDER BY declaration.declared_at ASC
        LIMIT p_limit
      ) pending;

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, NULL, 'rinovyx.deposit_payment.queue', 'queue',
       'manual_deposit_queue_read', clock_timestamp());

    RETURN result;
  END;
  $function$;

  CREATE FUNCTION public.platform_get_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.read'
       ) THEN
      RAISE EXCEPTION 'Platform deposit declaration read denied' USING ERRCODE = '42501';
    END IF;

    SELECT jsonb_build_object(
      'declarationId', declaration.declaration_id,
      'tenantId', declaration.tenant_id,
      'orderId', declaration.order_id,
      'amountMinorUnits', declaration.amount_minor_units::text,
      'currencyCode', snapshot.currency_code,
      'transferReference', declaration.transfer_reference,
      'destinationAccountRef', declaration.destination_account_ref,
      'declaredAt', declaration.declared_at,
      'state', CASE
        WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
          WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified') THEN 'verified'
        WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
          WHERE review.declaration_id = declaration.declaration_id) THEN 'rejected'
        ELSE 'submitted'
      END,
      'rejectionReason', (SELECT review.reason FROM public.rinovyx_deposit_declaration_reviews review
        WHERE review.declaration_id = declaration.declaration_id)
    ) INTO result
    FROM public.rinovyx_deposit_payment_declarations declaration
    JOIN public.rinovyx_deposit_order_snapshots snapshot
      ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
    WHERE declaration.declaration_id = p_declaration_id;

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, NULL, 'rinovyx.deposit_payment.detail', p_declaration_id::text,
       'manual_deposit_detail_read', clock_timestamp());

    RETURN result;
  END;
  $function$;

  CREATE FUNCTION public.platform_verify_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE declaration_row record; existing_verified boolean;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.verify'
       ) THEN
      RAISE EXCEPTION 'Platform deposit verification denied' USING ERRCODE = '42501';
    END IF;

    SELECT declaration.declaration_id, declaration.tenant_id, declaration.order_id,
           declaration.amount_minor_units, declaration.destination_account_ref,
           declaration.transfer_reference, snapshot.deposit_minor_units
      INTO declaration_row
      FROM public.rinovyx_deposit_payment_declarations declaration
      JOIN public.rinovyx_deposit_order_snapshots snapshot
        ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
     WHERE declaration.declaration_id = p_declaration_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind', 'not_found'); END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = declaration_row.tenant_id AND order_id = declaration_row.order_id
     FOR UPDATE;
    PERFORM set_config('app.tenant_id', declaration_row.tenant_id, true);

    SELECT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'deposit_verified')
      INTO existing_verified;
    IF existing_verified THEN RETURN jsonb_build_object('kind', 'already_verified'); END IF;
    IF declaration_row.amount_minor_units <> declaration_row.deposit_minor_units
       OR NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
         WHERE declaration_id = p_declaration_id AND event_type = 'payment_reported')
       OR EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews
         WHERE declaration_id = p_declaration_id) THEN
      RETURN jsonb_build_object('kind', 'not_verifiable');
    END IF;

    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
      amount_minor_units, destination_account_ref, transfer_reference,
      actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), declaration_row.tenant_id, declaration_row.order_id,
      declaration_row.declaration_id, 'deposit_verified',
      'admin-deposit-verified:' || declaration_row.declaration_id::text,
      declaration_row.amount_minor_units, declaration_row.destination_account_ref,
      declaration_row.transfer_reference, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, declaration_row.tenant_id, 'rinovyx.deposit_payment', p_declaration_id::text,
       'manual_deposit_verified', clock_timestamp());

    RETURN jsonb_build_object('kind', 'verified');
  END;
  $function$;

  CREATE FUNCTION public.platform_reject_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid,
    p_reason text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE declaration_row record;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_reason IS NULL OR length(btrim(p_reason)) < 1 OR length(p_reason) > 500
       OR p_reason ~ '[[:cntrl:]]'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.reject'
       ) THEN
      RAISE EXCEPTION 'Platform deposit rejection denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT declaration.declaration_id, declaration.tenant_id, declaration.order_id
      INTO declaration_row
      FROM public.rinovyx_deposit_payment_declarations declaration
     WHERE declaration.declaration_id = p_declaration_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind', 'not_found'); END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = declaration_row.tenant_id AND order_id = declaration_row.order_id
     FOR UPDATE;
    PERFORM set_config('app.tenant_id', declaration_row.tenant_id, true);

    IF EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'deposit_verified') THEN
      RETURN jsonb_build_object('kind', 'not_rejectable');
    END IF;
    IF EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews
      WHERE declaration_id = p_declaration_id) THEN
      RETURN jsonb_build_object('kind', 'already_rejected');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'payment_reported') THEN
      RETURN jsonb_build_object('kind', 'not_rejectable');
    END IF;

    INSERT INTO public.rinovyx_deposit_declaration_reviews (
      tenant_id, order_id, declaration_id, decision, reason, reviewer_user_id
    ) VALUES (
      declaration_row.tenant_id, declaration_row.order_id, declaration_row.declaration_id,
      'rejected', btrim(p_reason), p_actor_user_id
    );
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
      actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), declaration_row.tenant_id, declaration_row.order_id,
      declaration_row.declaration_id, 'reconciliation_exception',
      'admin-deposit-rejected:' || declaration_row.declaration_id::text,
      'admin', p_actor_user_id, clock_timestamp()
    );
    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, declaration_row.tenant_id, 'rinovyx.deposit_payment', p_declaration_id::text,
       'manual_deposit_rejected', clock_timestamp());

    RETURN jsonb_build_object('kind', 'rejected');
  END;
  $function$;

  ALTER FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 131 is forward-only to preserve manual deposit review and audit evidence.');
};

       OR requested_transfer_reference IS NULL
       OR requested_transfer_reference !~ '^[A-Za-z0-9._:-]{4,96}
  ALTER TABLE public.rinovyx_deposit_declaration_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_deposit_declaration_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_deposit_declaration_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_payment_declarations,
                  public.rinovyx_deposit_ledger_events,
                  public.rinovyx_deposit_order_snapshots,
                  public.orders,
                  public.platform_staff_accounts,
                  public.user_account_security,
                  public.platform_staff_role_assignments,
                  public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  AS $function$
  BEGIN
    RAISE EXCEPTION 'Deposit declaration review history is append-only';
  END;
  $function$;
  CREATE TRIGGER rinovyx_deposit_declaration_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_deposit_declaration_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation();

  CREATE FUNCTION public.platform_list_deposit_payment_declarations(
    p_actor_user_id uuid,
    p_limit integer DEFAULT 100
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.read'
       ) THEN
      RAISE EXCEPTION 'Platform deposit declaration read denied' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(item ORDER BY declared_at ASC), '[]'::jsonb)
      INTO result
      FROM (
        SELECT jsonb_build_object(
          'declarationId', declaration.declaration_id,
          'tenantId', declaration.tenant_id,
          'orderId', declaration.order_id,
          'amountMinorUnits', declaration.amount_minor_units::text,
          'currencyCode', snapshot.currency_code,
          'transferReference', declaration.transfer_reference,
          'destinationAccountRef', declaration.destination_account_ref,
          'declaredAt', declaration.declared_at,
          'state', CASE
            WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
              WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified') THEN 'verified'
            WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
              WHERE review.declaration_id = declaration.declaration_id) THEN 'rejected'
            ELSE 'submitted'
          END
        ) AS item, declaration.declared_at
        FROM public.rinovyx_deposit_payment_declarations declaration
        JOIN public.rinovyx_deposit_order_snapshots snapshot
          ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
        WHERE EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events reported
          WHERE reported.declaration_id = declaration.declaration_id AND reported.event_type = 'payment_reported')
          AND NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
            WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified')
          AND NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
            WHERE review.declaration_id = declaration.declaration_id)
        ORDER BY declaration.declared_at ASC
        LIMIT p_limit
      ) pending;

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, NULL, 'rinovyx.deposit_payment.queue', 'queue',
       'manual_deposit_queue_read', clock_timestamp());

    RETURN result;
  END;
  $function$;

  CREATE FUNCTION public.platform_get_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.read'
       ) THEN
      RAISE EXCEPTION 'Platform deposit declaration read denied' USING ERRCODE = '42501';
    END IF;

    SELECT jsonb_build_object(
      'declarationId', declaration.declaration_id,
      'tenantId', declaration.tenant_id,
      'orderId', declaration.order_id,
      'amountMinorUnits', declaration.amount_minor_units::text,
      'currencyCode', snapshot.currency_code,
      'transferReference', declaration.transfer_reference,
      'destinationAccountRef', declaration.destination_account_ref,
      'declaredAt', declaration.declared_at,
      'state', CASE
        WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
          WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified') THEN 'verified'
        WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
          WHERE review.declaration_id = declaration.declaration_id) THEN 'rejected'
        ELSE 'submitted'
      END,
      'rejectionReason', (SELECT review.reason FROM public.rinovyx_deposit_declaration_reviews review
        WHERE review.declaration_id = declaration.declaration_id)
    ) INTO result
    FROM public.rinovyx_deposit_payment_declarations declaration
    JOIN public.rinovyx_deposit_order_snapshots snapshot
      ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
    WHERE declaration.declaration_id = p_declaration_id;

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, NULL, 'rinovyx.deposit_payment.detail', p_declaration_id::text,
       'manual_deposit_detail_read', clock_timestamp());

    RETURN result;
  END;
  $function$;

  CREATE FUNCTION public.platform_verify_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE declaration_row record; existing_verified boolean;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.verify'
       ) THEN
      RAISE EXCEPTION 'Platform deposit verification denied' USING ERRCODE = '42501';
    END IF;

    SELECT declaration.declaration_id, declaration.tenant_id, declaration.order_id,
           declaration.amount_minor_units, declaration.destination_account_ref,
           declaration.transfer_reference, snapshot.deposit_minor_units
      INTO declaration_row
      FROM public.rinovyx_deposit_payment_declarations declaration
      JOIN public.rinovyx_deposit_order_snapshots snapshot
        ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
     WHERE declaration.declaration_id = p_declaration_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind', 'not_found'); END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = declaration_row.tenant_id AND order_id = declaration_row.order_id
     FOR UPDATE;
    PERFORM set_config('app.tenant_id', declaration_row.tenant_id, true);

    SELECT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'deposit_verified')
      INTO existing_verified;
    IF existing_verified THEN RETURN jsonb_build_object('kind', 'already_verified'); END IF;
    IF declaration_row.amount_minor_units <> declaration_row.deposit_minor_units
       OR NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
         WHERE declaration_id = p_declaration_id AND event_type = 'payment_reported')
       OR EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews
         WHERE declaration_id = p_declaration_id) THEN
      RETURN jsonb_build_object('kind', 'not_verifiable');
    END IF;

    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
      amount_minor_units, destination_account_ref, transfer_reference,
      actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), declaration_row.tenant_id, declaration_row.order_id,
      declaration_row.declaration_id, 'deposit_verified',
      'admin-deposit-verified:' || declaration_row.declaration_id::text,
      declaration_row.amount_minor_units, declaration_row.destination_account_ref,
      declaration_row.transfer_reference, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, declaration_row.tenant_id, 'rinovyx.deposit_payment', p_declaration_id::text,
       'manual_deposit_verified', clock_timestamp());

    RETURN jsonb_build_object('kind', 'verified');
  END;
  $function$;

  CREATE FUNCTION public.platform_reject_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid,
    p_reason text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE declaration_row record;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_reason IS NULL OR length(btrim(p_reason)) < 1 OR length(p_reason) > 500
       OR p_reason ~ '[[:cntrl:]]'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.reject'
       ) THEN
      RAISE EXCEPTION 'Platform deposit rejection denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT declaration.declaration_id, declaration.tenant_id, declaration.order_id
      INTO declaration_row
      FROM public.rinovyx_deposit_payment_declarations declaration
     WHERE declaration.declaration_id = p_declaration_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind', 'not_found'); END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = declaration_row.tenant_id AND order_id = declaration_row.order_id
     FOR UPDATE;
    PERFORM set_config('app.tenant_id', declaration_row.tenant_id, true);

    IF EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'deposit_verified') THEN
      RETURN jsonb_build_object('kind', 'not_rejectable');
    END IF;
    IF EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews
      WHERE declaration_id = p_declaration_id) THEN
      RETURN jsonb_build_object('kind', 'already_rejected');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'payment_reported') THEN
      RETURN jsonb_build_object('kind', 'not_rejectable');
    END IF;

    INSERT INTO public.rinovyx_deposit_declaration_reviews (
      tenant_id, order_id, declaration_id, decision, reason, reviewer_user_id
    ) VALUES (
      declaration_row.tenant_id, declaration_row.order_id, declaration_row.declaration_id,
      'rejected', btrim(p_reason), p_actor_user_id
    );
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
      actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), declaration_row.tenant_id, declaration_row.order_id,
      declaration_row.declaration_id, 'reconciliation_exception',
      'admin-deposit-rejected:' || declaration_row.declaration_id::text,
      'admin', p_actor_user_id, clock_timestamp()
    );
    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, declaration_row.tenant_id, 'rinovyx.deposit_payment', p_declaration_id::text,
       'manual_deposit_rejected', clock_timestamp());

    RETURN jsonb_build_object('kind', 'rejected');
  END;
  $function$;

  ALTER FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 131 is forward-only to preserve manual deposit review and audit evidence.');
};
 THEN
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
         AND event_type IN ('seller_rejected', 'refund_initiated')
    ) OR EXISTS (
      SELECT 1 FROM public.rinovyx_deposit_ledger_events reported
       WHERE reported.tenant_id = credential_row.tenant_id
         AND reported.order_id = credential_row.order_id
         AND reported.event_type = 'payment_reported'
         AND NOT EXISTS (
           SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
            WHERE review.declaration_id = reported.declaration_id
              AND review.decision = 'rejected'
         )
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

  ALTER TABLE public.rinovyx_deposit_declaration_reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_deposit_declaration_reviews FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_deposit_declaration_reviews FROM PUBLIC, infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_deposit_declaration_reviews TO infinyx_platform_finance_executor;
  GRANT SELECT ON public.rinovyx_deposit_payment_declarations,
                  public.rinovyx_deposit_ledger_events,
                  public.rinovyx_deposit_order_snapshots,
                  public.orders,
                  public.platform_staff_accounts,
                  public.user_account_security,
                  public.platform_staff_role_assignments,
                  public.platform_role_permissions
    TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.rinovyx_deposit_ledger_events TO infinyx_platform_finance_executor;
  GRANT INSERT ON public.security_audit_events TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation()
  RETURNS trigger LANGUAGE plpgsql
  AS $function$
  BEGIN
    RAISE EXCEPTION 'Deposit declaration review history is append-only';
  END;
  $function$;
  CREATE TRIGGER rinovyx_deposit_declaration_review_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_deposit_declaration_reviews
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation();

  CREATE FUNCTION public.platform_list_deposit_payment_declarations(
    p_actor_user_id uuid,
    p_limit integer DEFAULT 100
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.read'
       ) THEN
      RAISE EXCEPTION 'Platform deposit declaration read denied' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(item ORDER BY declared_at ASC), '[]'::jsonb)
      INTO result
      FROM (
        SELECT jsonb_build_object(
          'declarationId', declaration.declaration_id,
          'tenantId', declaration.tenant_id,
          'orderId', declaration.order_id,
          'amountMinorUnits', declaration.amount_minor_units::text,
          'currencyCode', snapshot.currency_code,
          'transferReference', declaration.transfer_reference,
          'destinationAccountRef', declaration.destination_account_ref,
          'declaredAt', declaration.declared_at,
          'state', CASE
            WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
              WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified') THEN 'verified'
            WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
              WHERE review.declaration_id = declaration.declaration_id) THEN 'rejected'
            ELSE 'submitted'
          END
        ) AS item, declaration.declared_at
        FROM public.rinovyx_deposit_payment_declarations declaration
        JOIN public.rinovyx_deposit_order_snapshots snapshot
          ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
        WHERE EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events reported
          WHERE reported.declaration_id = declaration.declaration_id AND reported.event_type = 'payment_reported')
          AND NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
            WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified')
          AND NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
            WHERE review.declaration_id = declaration.declaration_id)
        ORDER BY declaration.declared_at ASC
        LIMIT p_limit
      ) pending;

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, NULL, 'rinovyx.deposit_payment.queue', 'queue',
       'manual_deposit_queue_read', clock_timestamp());

    RETURN result;
  END;
  $function$;

  CREATE FUNCTION public.platform_get_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.read'
       ) THEN
      RAISE EXCEPTION 'Platform deposit declaration read denied' USING ERRCODE = '42501';
    END IF;

    SELECT jsonb_build_object(
      'declarationId', declaration.declaration_id,
      'tenantId', declaration.tenant_id,
      'orderId', declaration.order_id,
      'amountMinorUnits', declaration.amount_minor_units::text,
      'currencyCode', snapshot.currency_code,
      'transferReference', declaration.transfer_reference,
      'destinationAccountRef', declaration.destination_account_ref,
      'declaredAt', declaration.declared_at,
      'state', CASE
        WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
          WHERE verified.declaration_id = declaration.declaration_id AND verified.event_type = 'deposit_verified') THEN 'verified'
        WHEN EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews review
          WHERE review.declaration_id = declaration.declaration_id) THEN 'rejected'
        ELSE 'submitted'
      END,
      'rejectionReason', (SELECT review.reason FROM public.rinovyx_deposit_declaration_reviews review
        WHERE review.declaration_id = declaration.declaration_id)
    ) INTO result
    FROM public.rinovyx_deposit_payment_declarations declaration
    JOIN public.rinovyx_deposit_order_snapshots snapshot
      ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
    WHERE declaration.declaration_id = p_declaration_id;

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, NULL, 'rinovyx.deposit_payment.detail', p_declaration_id::text,
       'manual_deposit_detail_read', clock_timestamp());

    RETURN result;
  END;
  $function$;

  CREATE FUNCTION public.platform_verify_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE declaration_row record; existing_verified boolean;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.verify'
       ) THEN
      RAISE EXCEPTION 'Platform deposit verification denied' USING ERRCODE = '42501';
    END IF;

    SELECT declaration.declaration_id, declaration.tenant_id, declaration.order_id,
           declaration.amount_minor_units, declaration.destination_account_ref,
           declaration.transfer_reference, snapshot.deposit_minor_units
      INTO declaration_row
      FROM public.rinovyx_deposit_payment_declarations declaration
      JOIN public.rinovyx_deposit_order_snapshots snapshot
        ON snapshot.tenant_id = declaration.tenant_id AND snapshot.order_id = declaration.order_id
     WHERE declaration.declaration_id = p_declaration_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind', 'not_found'); END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = declaration_row.tenant_id AND order_id = declaration_row.order_id
     FOR UPDATE;
    PERFORM set_config('app.tenant_id', declaration_row.tenant_id, true);

    SELECT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'deposit_verified')
      INTO existing_verified;
    IF existing_verified THEN RETURN jsonb_build_object('kind', 'already_verified'); END IF;
    IF declaration_row.amount_minor_units <> declaration_row.deposit_minor_units
       OR NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
         WHERE declaration_id = p_declaration_id AND event_type = 'payment_reported')
       OR EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews
         WHERE declaration_id = p_declaration_id) THEN
      RETURN jsonb_build_object('kind', 'not_verifiable');
    END IF;

    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
      amount_minor_units, destination_account_ref, transfer_reference,
      actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), declaration_row.tenant_id, declaration_row.order_id,
      declaration_row.declaration_id, 'deposit_verified',
      'admin-deposit-verified:' || declaration_row.declaration_id::text,
      declaration_row.amount_minor_units, declaration_row.destination_account_ref,
      declaration_row.transfer_reference, 'admin', p_actor_user_id, clock_timestamp()
    );

    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, declaration_row.tenant_id, 'rinovyx.deposit_payment', p_declaration_id::text,
       'manual_deposit_verified', clock_timestamp());

    RETURN jsonb_build_object('kind', 'verified');
  END;
  $function$;

  CREATE FUNCTION public.platform_reject_deposit_payment_declaration(
    p_actor_user_id uuid,
    p_declaration_id uuid,
    p_reason text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE declaration_row record;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_reason IS NULL OR length(btrim(p_reason)) < 1 OR length(p_reason) > 500
       OR p_reason ~ '[[:cntrl:]]'
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_staff_accounts staff
         JOIN public.user_account_security account ON account.user_id = staff.user_id
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions permission ON permission.role_key = assignment.role_key
         WHERE staff.user_id = p_actor_user_id AND staff.status = 'active'
           AND account.status = 'active'
           AND permission.permission_key = 'platform.finance.payment.reject'
       ) THEN
      RAISE EXCEPTION 'Platform deposit rejection denied or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT declaration.declaration_id, declaration.tenant_id, declaration.order_id
      INTO declaration_row
      FROM public.rinovyx_deposit_payment_declarations declaration
     WHERE declaration.declaration_id = p_declaration_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('kind', 'not_found'); END IF;

    PERFORM 1 FROM public.orders
     WHERE tenant_id = declaration_row.tenant_id AND order_id = declaration_row.order_id
     FOR UPDATE;
    PERFORM set_config('app.tenant_id', declaration_row.tenant_id, true);

    IF EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'deposit_verified') THEN
      RETURN jsonb_build_object('kind', 'not_rejectable');
    END IF;
    IF EXISTS (SELECT 1 FROM public.rinovyx_deposit_declaration_reviews
      WHERE declaration_id = p_declaration_id) THEN
      RETURN jsonb_build_object('kind', 'already_rejected');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.rinovyx_deposit_ledger_events
      WHERE declaration_id = p_declaration_id AND event_type = 'payment_reported') THEN
      RETURN jsonb_build_object('kind', 'not_rejectable');
    END IF;

    INSERT INTO public.rinovyx_deposit_declaration_reviews (
      tenant_id, order_id, declaration_id, decision, reason, reviewer_user_id
    ) VALUES (
      declaration_row.tenant_id, declaration_row.order_id, declaration_row.declaration_id,
      'rejected', btrim(p_reason), p_actor_user_id
    );
    INSERT INTO public.rinovyx_deposit_ledger_events (
      event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
      actor_type, actor_user_id, occurred_at
    ) VALUES (
      gen_random_uuid(), declaration_row.tenant_id, declaration_row.order_id,
      declaration_row.declaration_id, 'reconciliation_exception',
      'admin-deposit-rejected:' || declaration_row.declaration_id::text,
      'admin', p_actor_user_id, clock_timestamp()
    );
    INSERT INTO public.security_audit_events
      (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
       resource_type, resource_id, reason_code, occurred_at)
    VALUES
      (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
       p_actor_user_id, declaration_row.tenant_id, 'rinovyx.deposit_payment', p_declaration_id::text,
       'manual_deposit_rejected', clock_timestamp());

    RETURN jsonb_build_object('kind', 'rejected');
  END;
  $function$;

  ALTER FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_deposit_declaration_review_mutation() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_list_deposit_payment_declarations(uuid, integer) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_get_deposit_payment_declaration(uuid, uuid) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_verify_deposit_payment_declaration(uuid, uuid) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_reject_deposit_payment_declaration(uuid, uuid, text) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 131 is forward-only to preserve manual deposit review and audit evidence.');
};
