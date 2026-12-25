exports.shorthands = undefined;

/**
 * Retires the legacy 24-hour review queue built from seller-reported buyer
 * payment attestations. Under V1 direct settlement, RINOVYX does not verify
 * buyer-to-seller transfers. Historical outbox rows remain preserved.
 */
exports.up = pgm => {
  pgm.sql(`
    -- Migration 074 made the finance executor the function owner and revoked
    -- SET from the migration login. Re-enable SET only for this owner-only replacement.
    GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;

    -- Migration 074 revoked CREATE from the executor after defining its function.
    -- Re-grant it only for this replacement, then revoke it immediately after RESET ROLE.
    GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
    SET LOCAL ROLE infinyx_platform_finance_executor;

    CREATE OR REPLACE FUNCTION public.platform_list_due_commission_reviews(p_actor_user_id uuid)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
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

      -- Buyer-to-seller transfers are outside RINOVYX. Historical receipt
      -- attestations are not finance-review work and must not be shown as
      -- unpaid platform settlements or bank-verification tasks.
      RETURN '[]'::jsonb;
    END;
    $function$;

    COMMENT ON FUNCTION public.platform_list_due_commission_reviews(uuid)
      IS 'Retired for V1 direct settlement: never reviews buyer-to-seller payment attestations. Historical outbox rows are retained. A separate commission-revenue reconciliation queue is required.';

    -- Restore the dedicated migration login and immediately remove SET capability.
    RESET ROLE;
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;
    REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER;
  `);
};

exports.down = () => {
  throw new Error('Migration 078 is forward-only: re-exposing buyer-to-seller attestations as platform finance review would violate the V1 payment boundary.');
};
