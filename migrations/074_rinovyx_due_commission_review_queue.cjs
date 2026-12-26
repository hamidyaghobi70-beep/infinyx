exports.shorthands = undefined;

/**
 * Read-only platform finance queue for seller payment-receipt events whose
 * database-owned 24-hour review deadline has elapsed. This does not decide
 * that money is unpaid and cannot suspend or restrict a merchant.
 */
exports.up = pgm => {
  pgm.sql(`
    -- This migration runs after 039 has removed the temporary SET membership.
    -- Re-enable SET ROLE only for this ownership transfer; do not inherit finance privileges.
    GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;

    GRANT SELECT (job_id, tenant_id, receipt_id, due_at, state, last_error_code, created_at)
      ON public.rinovyx_commission_suspension_outbox TO infinyx_platform_finance_executor;
    GRANT SELECT (receipt_id, tenant_id, order_id, amount_minor_units, currency_code, received_at)
      ON public.rinovyx_order_payment_receipts TO infinyx_platform_finance_executor;
    GRANT SELECT (tenant_id, order_id, status)
      ON public.orders TO infinyx_platform_finance_executor;

    -- Grant schema creation only for the function-creation window. Migration 039
    -- intentionally removed this privilege from the executor after prior ownership transfers.
    GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor;

    -- Create the SECURITY DEFINER function while acting as its intended owner.
    SET LOCAL ROLE infinyx_platform_finance_executor;

    CREATE FUNCTION public.platform_list_due_commission_reviews(p_actor_user_id uuid)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1
             FROM public.platform_staff_accounts staff
             JOIN public.platform_staff_role_assignments assignment
               ON assignment.user_id = staff.user_id AND assignment.revoked_at IS NULL
             JOIN public.platform_role_permissions permission
               ON permission.role_key = assignment.role_key
            WHERE staff.user_id = p_actor_user_id
              AND staff.status = 'active'
              AND EXISTS (SELECT 1 FROM public.user_account_security account
                           WHERE account.user_id = p_actor_user_id AND account.status = 'active')
              AND permission.permission_key = 'platform.finance.settlement.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE = '42501';
      END IF;

      SELECT COALESCE(jsonb_agg(row_data), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'reviewId', outbox.job_id,
            'tenantId', outbox.tenant_id,
            'receiptId', receipt.receipt_id,
            'orderId', receipt.order_id,
            'customerPaymentReceivedAt', receipt.received_at,
            'reviewDueAt', outbox.due_at,
            'customerPaymentAmountMinorUnits', receipt.amount_minor_units::text,
            'currencyCode', receipt.currency_code,
            'orderStatus', orders.status,
            'reviewState', outbox.state,
            'lastErrorCode', outbox.last_error_code
          ) AS row_data
            FROM public.rinovyx_commission_suspension_outbox outbox
            JOIN public.rinovyx_order_payment_receipts receipt
              ON receipt.tenant_id = outbox.tenant_id
             AND receipt.receipt_id = outbox.receipt_id
            JOIN public.orders orders
              ON orders.tenant_id = receipt.tenant_id
             AND orders.order_id = receipt.order_id
           WHERE outbox.due_at <= clock_timestamp()
             AND outbox.state IN ('pending', 'dead_letter')
           ORDER BY outbox.due_at ASC, outbox.tenant_id ASC, outbox.created_at ASC
           LIMIT 500
        ) due_reviews;

      RETURN result;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.platform_list_due_commission_reviews(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.platform_list_due_commission_reviews(uuid) TO infinyx_app;

    -- Return to the dedicated migration login, then remove both temporary privileges.
    RESET ROLE;
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;
    REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER;
  `);
};

exports.down = () => {
  throw new Error('Migration 074 is forward-only to preserve finance-review queue access history.');
};
