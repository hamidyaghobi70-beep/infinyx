exports.shorthands = undefined;

/**
 * Durable, tenant-scoped cleanup intents for private product-image objects.
 * Upload intents are delayed so an interrupted upload can be reclaimed safely;
 * replaced objects enter the delete queue in the same transaction as the new
 * image pointer.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_private_product_image_cleanup (
      cleanup_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      object_key varchar(256) NOT NULL UNIQUE,
      status varchar(24) NOT NULL,
      attempts integer NOT NULL DEFAULT 0,
      available_at timestamptz NOT NULL,
      lease_token uuid,
      lease_until timestamptz,
      last_error varchar(64),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_private_product_image_cleanup_key_shape
        CHECK (object_key ~ '^product-images/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
      CONSTRAINT rinovyx_private_product_image_cleanup_status
        CHECK (status IN ('uploading', 'pending_delete')),
      CONSTRAINT rinovyx_private_product_image_cleanup_attempts
        CHECK (attempts BETWEEN 0 AND 1000000),
      CONSTRAINT rinovyx_private_product_image_cleanup_lease_pair
        CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
      CONSTRAINT rinovyx_private_product_image_cleanup_error
        CHECK (last_error IS NULL OR last_error = 'provider_delete_failed')
    );

    CREATE INDEX rinovyx_private_product_image_cleanup_due_idx
      ON public.rinovyx_private_product_image_cleanup
         (tenant_id, available_at, created_at);

    ALTER TABLE public.rinovyx_private_product_image_cleanup ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_private_product_image_cleanup FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_private_product_image_cleanup_tenant_scope
      ON public.rinovyx_private_product_image_cleanup
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_private_product_image_cleanup FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE, DELETE
      ON public.rinovyx_private_product_image_cleanup TO infinyx_app;
  `);
};

exports.down = pgm => {
  pgm.sql(`
    REVOKE ALL ON public.rinovyx_private_product_image_cleanup FROM infinyx_app;
    DROP TABLE public.rinovyx_private_product_image_cleanup;
  `);
};
