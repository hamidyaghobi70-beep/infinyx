exports.shorthands = undefined;

/**
 * Read-only, permission-checked access to the manual refund operator queue.
 * The application role receives EXECUTE only; underlying finance tables remain private.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.platform_list_manual_refunds(uuid,integer)') IS NOT NULL
       OR to_regprocedure('public.platform_get_manual_refund(uuid,uuid,text)') IS NOT NULL THEN
      RAISE EXCEPTION 'Manual refund read functions already exist; refusing unknown definitions';
    END IF;
    IF to_regclass('public.rinovyx_refund_beneficiary_confirmations') IS NULL
       OR to_regclass('public.rinovyx_refund_bank_evidence_reviews') IS NULL
       OR to_regclass('public.rinovyx_deposit_ledger_events') IS NULL
       OR to_regclass('public.rinovyx_deposit_order_snapshots') IS NULL
       OR to_regprocedure('public.platform_check_permission(uuid,text)') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_finance_executor') THEN
      RAISE EXCEPTION 'Manual refund read prerequisites are missing';
    END IF;
  END;
  $preflight$;

  -- Migration 135 intentionally removed temporary SET ROLE access.
  -- Re-enable it only for creating and granting these restricted read functions.
  GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
  SET LOCAL ROLE infinyx_platform_finance_executor;

  CREATE FUNCTION public.platform_list_manual_refunds(
    p_actor_user_id uuid,
    p_limit integer
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog,public
  SET row_security = off
  AS $function$
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id',true),'')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
       OR public.platform_check_permission(p_actor_user_id,'platform.finance.refund.complete') IS DISTINCT FROM 'allowed' THEN
      RAISE EXCEPTION 'Manual refund read permission denied' USING ERRCODE='42501';
    END IF;

    RETURN COALESCE((
      WITH pending AS (
        SELECT DISTINCT ON (tenant_id,order_id,refund_reference)
               tenant_id,order_id,refund_reference,amount_minor_units,occurred_at
          FROM public.rinovyx_deposit_ledger_events
         WHERE event_type='refund_initiated'
         ORDER BY tenant_id,order_id,refund_reference,occurred_at DESC
      ),
      bounded AS (
        SELECT p.tenant_id,p.order_id,p.refund_reference,p.amount_minor_units,p.occurred_at,s.currency_code
          FROM pending p
          JOIN public.rinovyx_deposit_order_snapshots s
            ON s.tenant_id=p.tenant_id AND s.order_id=p.order_id
         WHERE p.amount_minor_units=s.deposit_minor_units
           AND NOT EXISTS (
             SELECT 1 FROM public.rinovyx_deposit_ledger_events completed
              WHERE completed.tenant_id=p.tenant_id AND completed.order_id=p.order_id
                AND completed.refund_reference=p.refund_reference AND completed.event_type='refund_completed'
           )
         ORDER BY p.occurred_at ASC
         LIMIT p_limit
      )
      SELECT jsonb_agg(jsonb_build_object(
        'tenantId',p.tenant_id,
        'orderId',p.order_id,
        'refundReference',p.refund_reference,
        'amountMinorUnits',p.amount_minor_units::text,
        'currencyCode',p.currency_code,
        'initiatedAt',p.occurred_at,
        'beneficiaryConfirmed',(b.confirmation_id IS NOT NULL),
        'evidenceRecorded',(e.evidence_review_id IS NOT NULL)
      ) ORDER BY p.occurred_at ASC)
        FROM bounded p
        LEFT JOIN public.rinovyx_refund_beneficiary_confirmations b
          ON b.tenant_id=p.tenant_id AND b.order_id=p.order_id AND b.refund_reference=p.refund_reference
        LEFT JOIN public.rinovyx_refund_bank_evidence_reviews e
          ON e.tenant_id=p.tenant_id AND e.order_id=p.order_id AND e.refund_reference=p.refund_reference
    ),'[]'::jsonb);
  END;
  $function$;

  CREATE FUNCTION public.platform_get_manual_refund(
    p_actor_user_id uuid,
    p_order_id uuid,
    p_refund_reference text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog,public
  SET row_security = off
  AS $function$
  DECLARE result jsonb;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id',true),'')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL
       OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR public.platform_check_permission(p_actor_user_id,'platform.finance.refund.complete') IS DISTINCT FROM 'allowed' THEN
      RAISE EXCEPTION 'Manual refund read permission denied' USING ERRCODE='42501';
    END IF;

    SELECT jsonb_build_object(
      'tenantId',p.tenant_id,
      'orderId',p.order_id,
      'refundReference',p.refund_reference,
      'amountMinorUnits',p.amount_minor_units::text,
      'currencyCode',s.currency_code,
      'initiatedAt',p.occurred_at,
      'beneficiaryAccountRef',b.beneficiary_account_ref,
      'confirmationMethod',b.confirmation_method,
      'buyerConfirmationRef',b.buyer_confirmation_ref,
      'confirmationReason',b.confirmation_reason,
      'beneficiaryConfirmedAt',b.confirmed_at,
      'bankTransactionId',e.bank_transaction_id,
      'bankSettledAt',e.bank_settled_at,
      'transferReference',e.transfer_reference,
      'reviewReason',e.review_reason,
      'evidenceReviewedAt',e.reviewed_at,
      'completed',(completed.event_id IS NOT NULL)
    ) INTO result
      FROM public.rinovyx_deposit_ledger_events p
      JOIN public.rinovyx_deposit_order_snapshots s
        ON s.tenant_id=p.tenant_id AND s.order_id=p.order_id
      LEFT JOIN public.rinovyx_refund_beneficiary_confirmations b
        ON b.tenant_id=p.tenant_id AND b.order_id=p.order_id AND b.refund_reference=p.refund_reference
      LEFT JOIN public.rinovyx_refund_bank_evidence_reviews e
        ON e.tenant_id=p.tenant_id AND e.order_id=p.order_id AND e.refund_reference=p.refund_reference
      LEFT JOIN public.rinovyx_deposit_ledger_events completed
        ON completed.tenant_id=p.tenant_id AND completed.order_id=p.order_id
       AND completed.refund_reference=p.refund_reference AND completed.event_type='refund_completed'
     WHERE p.event_type='refund_initiated'
       AND p.order_id=p_order_id
       AND p.refund_reference=p_refund_reference
       AND p.amount_minor_units=s.deposit_minor_units
     ORDER BY p.occurred_at DESC
     LIMIT 1;

    RETURN result;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.platform_list_manual_refunds(uuid,integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.platform_get_manual_refund(uuid,uuid,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_list_manual_refunds(uuid,integer) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.platform_get_manual_refund(uuid,uuid,text) TO infinyx_app;

  COMMENT ON FUNCTION public.platform_list_manual_refunds(uuid,integer) IS
    'Permission-checked read of pending full-deposit refunds; exposes no private object keys or raw bank account data.';
  COMMENT ON FUNCTION public.platform_get_manual_refund(uuid,uuid,text) IS
    'Permission-checked refund detail read; exposes only masked beneficiary and bank review metadata.';

  RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;
  REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 136 is forward-only to preserve finance read authorization history.');
};
