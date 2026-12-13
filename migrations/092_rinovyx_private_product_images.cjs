exports.shorthands = undefined;

/**
 * Private seller product-image metadata. Objects remain in a private bucket;
 * only the authenticated tenant API may retrieve and proxy the private objects.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE UNIQUE INDEX products_tenant_product_id_unique
      ON public.products (tenant_id, product_id);

    CREATE TABLE public.rinovyx_private_product_images (
      asset_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      product_id uuid NOT NULL,
      object_key varchar(256) NOT NULL UNIQUE,
      content_type varchar(32) NOT NULL,
      byte_size bigint NOT NULL,
      sha256 bytea NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_private_product_image_product_fk
        FOREIGN KEY (tenant_id, product_id)
        REFERENCES public.products(tenant_id, product_id) ON DELETE CASCADE,
      CONSTRAINT rinovyx_private_product_image_key_shape
        CHECK (object_key ~ '^product-images/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
      CONSTRAINT rinovyx_private_product_image_type
        CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
      CONSTRAINT rinovyx_private_product_image_size
        CHECK (byte_size BETWEEN 1 AND 5242880),
      CONSTRAINT rinovyx_private_product_image_hash
        CHECK (octet_length(sha256) = 32),
      CONSTRAINT rinovyx_private_product_image_one_per_product
        UNIQUE (tenant_id, product_id)
    );

    CREATE INDEX rinovyx_private_product_images_tenant_created_idx
      ON public.rinovyx_private_product_images (tenant_id, created_at DESC);

    ALTER TABLE public.rinovyx_private_product_images ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_private_product_images FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_private_product_images_tenant_scope
      ON public.rinovyx_private_product_images
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_private_product_images FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE
      ON public.rinovyx_private_product_images TO infinyx_app;
  `);
};

exports.down = pgm => {
  pgm.sql(`
    REVOKE ALL ON public.rinovyx_private_product_images FROM infinyx_app;
    DROP TABLE public.rinovyx_private_product_images;
    DROP INDEX public.products_tenant_product_id_unique;
  `);
};
