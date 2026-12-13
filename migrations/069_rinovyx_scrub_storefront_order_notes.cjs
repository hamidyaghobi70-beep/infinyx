exports.shorthands = undefined;

/**
 * Removes legacy buyer-provided notes from existing storefront orders after
 * migration 068 installed the permanent write-time privacy guard.
 */
exports.up = pgm => {
  pgm.sql(`
    UPDATE public.orders
       SET notes = NULL,
           updated_at = clock_timestamp()
     WHERE order_origin = 'storefront'
       AND notes IS NOT NULL;
  `);
};

exports.down = () => {
  throw new Error('Migration 069 is forward-only because removed buyer notes may contain personal data.');
};
