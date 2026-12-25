exports.shorthands = undefined;

/**
 * Expands private product-image metadata from the historical 5 MiB limit to
 * the V1 per-tenant aggregate allowance. Historical migration 092 is immutable.
 */
exports.up = pgm => pgm.sql(`
  ALTER TABLE public.rinovyx_private_product_images
    DROP CONSTRAINT rinovyx_private_product_image_size;

  ALTER TABLE public.rinovyx_private_product_images
    ADD CONSTRAINT rinovyx_private_product_image_size
    CHECK (byte_size BETWEEN 1 AND 104857600);
`);

exports.down = () => {
  throw new Error('Migration 194 is forward-only: image assets above the historical 5 MiB ceiling may exist.');
};
