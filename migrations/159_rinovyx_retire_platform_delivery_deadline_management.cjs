exports.shorthands = undefined;

/**
 * Retires platform-imposed seller delivery deadlines, extensions and breach scoring.
 * Seller and buyer agree delivery terms directly. Historical tables and migrations
 * remain immutable; this migration only removes application execution privileges.
 */
exports.up = pgm => pgm.sql(`
  REVOKE ALL ON FUNCTION public.rinovyx_request_seller_delivery_deadline_extension(uuid, integer, text, text)
    FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_accept_seller_delivery_deadline_extension(bytea, uuid, text)
    FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.rinovyx_record_overdue_seller_deliveries(integer)
    FROM PUBLIC, infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 159 is forward-only: retired platform delivery-deadline privileges must not be restored.');
};
