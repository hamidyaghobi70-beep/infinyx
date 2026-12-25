exports.shorthands = undefined;

/**
 * Enforces the V1 per-file image ceiling in PostgreSQL as well as the API.
 * The 100 MiB aggregate tenant quota remains separately enforced by migration
 * 195; this constraint limits each individual stored image to 10 MiB.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF EXISTS (
      SELECT 1
        FROM public.rinovyx_private_product_images
       WHERE byte_size > 10485760
    ) THEN
      RAISE EXCEPTION 'Existing product image exceeds the new 10 MiB per-file limit'
        USING ERRCODE = '23514';
    END IF;
  END;
  $preflight$;

  ALTER TABLE public.rinovyx_private_product_images
    ADD CONSTRAINT rinovyx_private_product_image_file_size
    CHECK (byte_size BETWEEN 1 AND 10485760);
`);

exports.down = () => {
  throw new Error('Migration 197 is forward-only: the per-file image limit must not be silently relaxed.');
};
