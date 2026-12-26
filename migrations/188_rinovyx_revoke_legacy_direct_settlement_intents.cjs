exports.shorthands = undefined;

/**
 * Retires the legacy direct-settlement storefront order writers from the
 * application privilege group. V1 public storefront checkout must use the
 * deposit-based writer and immutable deposit snapshots.
 *
 * The old functions remain in the schema for historical compatibility, but
 * the runtime app role must not be able to create orders through that path.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_app'
    ) THEN
      RAISE EXCEPTION 'RINOVYX application role is missing; refusing legacy writer ACL migration';
    END IF;

    IF to_regprocedure('public.rinovyx_submit_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean)') IS NULL
       OR to_regprocedure('public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean)') IS NULL
       OR to_regprocedure('public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,jsonb,text,text,text,boolean,text)') IS NULL
       OR to_regprocedure('public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean)') IS NULL
       OR to_regprocedure('public.rinovyx_submit_encrypted_direct_settlement_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)') IS NULL
       OR to_regprocedure('public.rinovyx_submit_encrypted_deposit_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)') IS NULL
       OR to_regprocedure('public.rinovyx_submit_storefront_order_intent_with_attribution(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text,text)') IS NULL THEN
      RAISE EXCEPTION 'Expected legacy or current deposit storefront writer signature is missing';
    END IF;
  END;
  $preflight$;

  REVOKE ALL ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
    text,text,text,text,text,jsonb,text,text,text,boolean
  ) FROM PUBLIC, infinyx_app;

  REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
    text,text,text,text,text,jsonb,text,text,text,boolean
  ) FROM PUBLIC, infinyx_app;

  REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
    text,text,text,text,text,jsonb,text,text,text,boolean,text
  ) FROM PUBLIC, infinyx_app;

  REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
    text,text,text,text,text,text,text,jsonb,text,text,text,boolean
  ) FROM PUBLIC, infinyx_app;

  REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
    text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text
  ) FROM PUBLIC, infinyx_app;

  -- The only supported V1 public checkout writer is the deposit-based wrapper.
  -- Keep it explicitly callable by the application group, not by PUBLIC.
  REVOKE ALL ON FUNCTION public.rinovyx_submit_storefront_order_intent_with_attribution(
    text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text,text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_submit_storefront_order_intent_with_attribution(
    text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text,text
  ) TO infinyx_app;

  COMMENT ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
    text,text,text,text,text,text,text,jsonb,text,text,text,boolean
  ) IS 'Legacy direct-settlement storefront writer retained for schema compatibility only; PUBLIC and infinyx_app execution revoked by migration 188. Use the V1 deposit-based storefront order-intent path.';

  COMMENT ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
    text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text
  ) IS 'Legacy direct-settlement storefront writer retained for schema compatibility only; PUBLIC and infinyx_app execution revoked by migration 188. Use the V1 deposit-based storefront order-intent path.';
`);

exports.down = () => {
  throw new Error('Migration 188 is forward-only: legacy direct-settlement writers must remain unavailable to the runtime app role.');
};
