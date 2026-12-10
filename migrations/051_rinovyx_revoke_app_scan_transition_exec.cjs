exports.shorthands = undefined;

/**
 * Close the direct clean-state assertion path for the ordinary API database role.
 *
 * A dedicated scanner/verifier service and database identity must be deployed
 * before either upload route can be enabled. This migration intentionally does
 * not grant EXECUTE to a replacement role: no independently authenticated
 * verifier identity is provisioned by the application migration chain yet.
 */
exports.up = pgm => {
  pgm.sql(`
    REVOKE ALL ON FUNCTION public.rinovyx_transition_product_image_scan(text, uuid, varchar)
      FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_buyer_record_clean_receipt(bytea, uuid, varchar, char, varchar, bigint, uuid)
      FROM PUBLIC, infinyx_app;

    COMMENT ON FUNCTION public.rinovyx_transition_product_image_scan(text, uuid, varchar) IS
      'Verifier-only transition. EXECUTE is intentionally unavailable to the ordinary API role until an isolated scanner service identity is provisioned.';

    COMMENT ON FUNCTION public.rinovyx_buyer_record_clean_receipt(bytea, uuid, varchar, char, varchar, bigint, uuid) IS
      'Verifier-only receipt registration. EXECUTE is intentionally unavailable to the ordinary API role until an isolated scanner service identity is provisioned.';
  `);
};

exports.down = () => {
  throw new Error('Migration 051 is forward-only; do not restore ordinary-app EXECUTE on trusted scan transitions.');
};
