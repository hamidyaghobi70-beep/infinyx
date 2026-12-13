exports.shorthands = undefined;

/**
 * Restrict token-scoped buyer order-case SECURITY DEFINER functions to the
 * application runtime role. Public HTTP access is mediated by the RINOVYX API;
 * database-wide PUBLIC execution is not required for anonymous web visitors.
 */
exports.up = pgm => {
  pgm.sql(`
    REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_order_case(bytea, text, text)
      FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_order_cases(bytea)
      FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_buyer_respond_to_order_case(bytea, uuid, text)
      FROM PUBLIC;

    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_buyer_order_case(bytea, text, text)
      TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_order_cases(bytea)
      TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_buyer_respond_to_order_case(bytea, uuid, text)
      TO infinyx_app;

    COMMENT ON FUNCTION public.rinovyx_submit_buyer_order_case(bytea, text, text)
      IS 'Token-scoped buyer order-case submission; execution is limited to the RINOVYX application runtime role.';
    COMMENT ON FUNCTION public.rinovyx_get_buyer_order_cases(bytea)
      IS 'Token-scoped buyer order-case retrieval; execution is limited to the RINOVYX application runtime role.';
    COMMENT ON FUNCTION public.rinovyx_buyer_respond_to_order_case(bytea, uuid, text)
      IS 'Token-scoped buyer order-case response; execution is limited to the RINOVYX application runtime role.';
  `);
};

exports.down = () => {
  throw new Error('Migration 082 is forward-only: restoring PUBLIC execution would widen the SECURITY DEFINER trust boundary.');
};
