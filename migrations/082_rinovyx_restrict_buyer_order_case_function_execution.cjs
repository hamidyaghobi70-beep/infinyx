exports.shorthands = undefined;

/**
 * Keep buyer order-case bearer-token functions callable by the application
 * runtime, but not by arbitrary PostgreSQL roles through PUBLIC inheritance.
 * The HTTP endpoints remain public at the application layer and continue to
 * validate the high-entropy, expiring buyer token before invoking these
 * SECURITY DEFINER functions.
 */
exports.up = pgm => {
  pgm.sql(`
    REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_order_case(bytea, text, text)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_order_cases(bytea)
      FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_buyer_respond_to_order_case(bytea, uuid, text)
      FROM PUBLIC, infinyx_app;

    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_buyer_order_case(bytea, text, text)
      TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_order_cases(bytea)
      TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_buyer_respond_to_order_case(bytea, uuid, text)
      TO infinyx_app;

    COMMENT ON FUNCTION public.rinovyx_submit_buyer_order_case(bytea, text, text)
      IS 'Application-runtime only. Public HTTP access is mediated by the buyer bearer-token API; direct PostgreSQL PUBLIC execution is revoked.';
    COMMENT ON FUNCTION public.rinovyx_get_buyer_order_cases(bytea)
      IS 'Application-runtime only. Public HTTP access is mediated by the buyer bearer-token API; direct PostgreSQL PUBLIC execution is revoked.';
    COMMENT ON FUNCTION public.rinovyx_buyer_respond_to_order_case(bytea, uuid, text)
      IS 'Application-runtime only. Public HTTP access is mediated by the buyer bearer-token API; direct PostgreSQL PUBLIC execution is revoked.';
  `);
};

exports.down = () => {
  throw new Error('Migration 082 is forward-only: restoring PUBLIC execution would reintroduce an unnecessary SECURITY DEFINER privilege grant.');
};
