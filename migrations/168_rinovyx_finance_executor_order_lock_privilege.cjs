exports.shorthands = undefined;

/**
 * The manual deposit verifier serializes verification against the immutable
 * order row with SELECT ... FOR UPDATE. PostgreSQL requires UPDATE privilege
 * on at least one column for that row-locking clause. Keep this privilege on a
 * dedicated non-login executor rather than the shared finance executor:
 * the refund executor inherits the latter and must not inherit order-key
 * update privilege.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.platform_verify_deposit_payment_declaration(uuid,uuid)') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_finance_executor')
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_deposit_verifier_executor') THEN
      RAISE EXCEPTION 'Deposit verifier executor prerequisites are missing or already exist';
    END IF;
  END;
  $preflight$;

  CREATE ROLE infinyx_platform_deposit_verifier_executor NOLOGIN INHERIT BYPASSRLS;
  GRANT SELECT ON
    public.rinovyx_deposit_payment_declarations,
    public.rinovyx_deposit_ledger_events,
    public.rinovyx_deposit_order_snapshots,
    public.rinovyx_deposit_declaration_reviews,
    public.orders,
    public.platform_staff_accounts,
    public.user_account_security,
    public.platform_staff_role_assignments,
    public.platform_role_permissions
  TO infinyx_platform_deposit_verifier_executor;
  GRANT INSERT ON
    public.rinovyx_deposit_ledger_events,
    public.security_audit_events
  TO infinyx_platform_deposit_verifier_executor;
  GRANT UPDATE (order_id) ON public.orders TO infinyx_platform_deposit_verifier_executor;

  GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  GRANT infinyx_platform_deposit_verifier_executor TO infinyx_platform_finance_executor WITH SET TRUE, INHERIT FALSE;
  GRANT CREATE ON SCHEMA public TO infinyx_platform_deposit_verifier_executor;
  SET LOCAL ROLE infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_verify_deposit_payment_declaration(uuid,uuid)
    OWNER TO infinyx_platform_deposit_verifier_executor;
  RESET ROLE;
  REVOKE infinyx_platform_deposit_verifier_executor FROM infinyx_platform_finance_executor;
  REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER;
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_deposit_verifier_executor;
`);

exports.down = () => {
  throw new Error('Migration 168 is forward-only to preserve least-privilege deposit verification locking.');
};
