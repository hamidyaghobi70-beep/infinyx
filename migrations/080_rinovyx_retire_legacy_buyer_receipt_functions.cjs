exports.shorthands = undefined;

/**
 * V1 direct settlement retires the legacy buyer receipt/token API at the
 * database privilege boundary. Historical tables and evidence are preserved;
 * only obsolete runtime execution paths are revoked.
 */
exports.up = pgm => {
  pgm.sql(`
    REVOKE ALL ON FUNCTION public.rinovyx_submit_public_storefront_order(
      text, text, text, text, text, jsonb, text, text
    ) FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_confirm_public_order_receipt(bytea)
      FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_get_public_order_status(bytea)
      FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_record_buyer_receipt_evidence(
      bytea, text, text, bigint, bytea
    ) FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_receipt_evidence(bytea, uuid)
      FROM PUBLIC, infinyx_app;

    COMMENT ON FUNCTION public.rinovyx_submit_public_storefront_order(
      text, text, text, text, text, jsonb, text, text
    ) IS 'Retired for V1 direct settlement. Buyer receipt/token flow is not available; use rinovyx_submit_direct_settlement_order_intent.';

    COMMENT ON FUNCTION public.rinovyx_confirm_public_order_receipt(bytea)
      IS 'Retired for V1 direct settlement. Buyer payment confirmation is seller responsibility.';

    COMMENT ON FUNCTION public.rinovyx_get_public_order_status(bytea)
      IS 'Retired for V1 direct settlement. Legacy buyer token status flow is not available.';

    COMMENT ON FUNCTION public.rinovyx_record_buyer_receipt_evidence(bytea, text, text, bigint, bytea)
      IS 'Retired for V1 direct settlement. RINOVYX does not collect buyer-to-seller payment evidence.';

    COMMENT ON FUNCTION public.rinovyx_get_buyer_receipt_evidence(bytea, uuid)
      IS 'Retired for V1 direct settlement. RINOVYX does not expose buyer-to-seller payment evidence.';
  `);
};

exports.down = () => {
  throw new Error('Migration 080 is forward-only: restoring buyer receipt functions would violate the V1 direct-settlement money-flow contract.');
};
