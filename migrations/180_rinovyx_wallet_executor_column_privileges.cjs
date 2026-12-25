exports.shorthands = undefined;

/**
 * Remove legacy table-wide read access from the internal wallet executor.
 * Keep only the exact columns needed by approved fee-remedy workflows and
 * the authenticated read-only checkout quote. In particular, bank transfer
 * references and private deposit evidence are not wallet-executor inputs.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
     WHERE rolname = 'infinyx_rinovyx_wallet_executor'
  ) OR to_regclass('public.rinovyx_buyer_order_account_links') IS NULL
    OR to_regclass('public.orders') IS NULL
    OR to_regclass('public.rinovyx_deposit_order_snapshots') IS NULL
    OR to_regclass('public.rinovyx_deposit_ledger_events') IS NULL THEN
    RAISE EXCEPTION 'RINOVYX wallet executor privilege hardening prerequisites are missing';
  END IF;
END;
$preflight$;

REVOKE SELECT ON public.rinovyx_buyer_order_account_links,
  public.orders,
  public.rinovyx_deposit_order_snapshots,
  public.rinovyx_deposit_ledger_events
  FROM infinyx_rinovyx_wallet_executor;

GRANT SELECT (tenant_id,order_id,buyer_user_id)
  ON public.rinovyx_buyer_order_account_links
  TO infinyx_rinovyx_wallet_executor;

GRANT SELECT (tenant_id,order_id,status,cancelled_at,order_origin)
  ON public.orders
  TO infinyx_rinovyx_wallet_executor;

GRANT SELECT (tenant_id,order_id,deposit_minor_units,currency_code,currency_minor_unit_exponent)
  ON public.rinovyx_deposit_order_snapshots
  TO infinyx_rinovyx_wallet_executor;

GRANT SELECT (tenant_id,order_id,event_id,event_type,amount_minor_units)
  ON public.rinovyx_deposit_ledger_events
  TO infinyx_rinovyx_wallet_executor;

GRANT infinyx_rinovyx_wallet_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
SET LOCAL ROLE infinyx_rinovyx_wallet_executor;
COMMENT ON FUNCTION public.rinovyx_get_buyer_fee_checkout_quote(uuid) IS
  'Read-only authenticated buyer fee quote. The wallet executor has column-level access only and cannot read bank transfer identifiers or private payment evidence.';
RESET ROLE;
REVOKE SET OPTION FOR infinyx_rinovyx_wallet_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 180 is forward-only: restoring broad wallet-executor reads would weaken financial data isolation.');
};
