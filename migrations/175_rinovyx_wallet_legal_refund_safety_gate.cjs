exports.shorthands = undefined;

/**
 * Keep buyer credit election disabled until the legally required cash-refund
 * exception and compensating-credit workflow is implemented. The statutory/original-payment refund path
 * must remain available after any voluntary wallet credit; the previous guard could block it.
 *
 * This migration is deliberately fail-closed: it only applies while no wallet
 * credits/elections have been issued. It removes the refund-blocking trigger
 * and revokes application execution of the election function. It does not
 * alter historical ledger or journal evidence and does not issue credit.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regclass('public.rinovyx_buyer_wallet_remedy_elections') IS NULL
     OR to_regclass('public.rinovyx_buyer_wallet_ledger_entries') IS NULL
     OR to_regprocedure('public.rinovyx_elect_buyer_wallet_credit(uuid)') IS NULL
     OR to_regprocedure('public.guard_rinovyx_cash_refund_after_wallet_credit()') IS NULL THEN
    RAISE EXCEPTION 'RINOVYX wallet remedy safety prerequisites are missing';
  END IF;

  IF EXISTS (SELECT 1 FROM public.rinovyx_buyer_wallet_remedy_elections)
     OR EXISTS (SELECT 1 FROM public.rinovyx_buyer_wallet_ledger_entries) THEN
    RAISE EXCEPTION 'Wallet remedy safety migration requires an empty election and wallet ledger; manual audited remediation is required';
  END IF;
END;
$preflight$;

-- No application-facing buyer election is permitted until a legal cash-refund
-- exception and any required wallet-credit reversal are implemented.
GRANT infinyx_rinovyx_wallet_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
SET LOCAL ROLE infinyx_rinovyx_wallet_executor;
REVOKE ALL ON FUNCTION public.rinovyx_elect_buyer_wallet_credit(uuid)
  FROM PUBLIC, infinyx_app;
RESET ROLE;

-- The migration runner owns the ledger table and removes its trigger.
-- The dedicated executor owns the trigger function and election entry point.
DROP TRIGGER IF EXISTS a_rinovyx_wallet_credit_cash_refund_guard
  ON public.rinovyx_deposit_ledger_events;
SET LOCAL ROLE infinyx_rinovyx_wallet_executor;
DROP FUNCTION public.guard_rinovyx_cash_refund_after_wallet_credit();

COMMENT ON FUNCTION public.rinovyx_elect_buyer_wallet_credit(uuid) IS
  'Disabled for the application role pending legally compliant cash-refund exception and compensating wallet-credit workflow. Do not grant execution until that workflow is implemented and audited.';
RESET ROLE;
REVOKE SET OPTION FOR infinyx_rinovyx_wallet_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 175 is forward-only; re-enabling wallet election requires a separately reviewed legal-refund implementation.');
};
