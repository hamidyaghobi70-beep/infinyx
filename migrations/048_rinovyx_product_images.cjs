exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE rinovyx_product_images (
      image_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      product_id uuid NOT NULL,
      object_key varchar(36) NOT NULL UNIQUE
        CHECK (object_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
      sha256 char(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
      detected_mime varchar(32) NOT NULL
        CHECK (detected_mime IN ('image/jpeg','image/png','image/webp')),
      byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 10485760),
      scan_status varchar(16) NOT NULL DEFAULT 'quarantined'
        CHECK (scan_status IN ('quarantined','clean','rejected')),
      uploaded_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT now(),
      archived_at timestamptz,
      UNIQUE (tenant_id, image_id),
      FOREIGN KEY (tenant_id, product_id)
        REFERENCES products(tenant_id, product_id) ON DELETE RESTRICT,
      CHECK (archived_at IS NULL OR archived_at >= created_at)
    );

    CREATE INDEX rinovyx_product_images_product_order_idx
      ON rinovyx_product_images(tenant_id, product_id, created_at, image_id)
      WHERE archived_at IS NULL;

    ALTER TABLE rinovyx_product_images ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_product_images FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_product_images_tenant_scope ON rinovyx_product_images
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    CREATE FUNCTION guard_rinovyx_product_image_metadata()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.scan_status <> 'quarantined' THEN
          RAISE EXCEPTION 'Product images must enter quarantine before scanning';
        END IF;
        RETURN NEW;
      END IF;
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Product image metadata is retained; archive the image instead';
      END IF;
      IF (NEW.image_id, NEW.tenant_id, NEW.product_id, NEW.object_key,
          NEW.sha256, NEW.detected_mime, NEW.byte_size, NEW.uploaded_by_user_id, NEW.created_at)
         IS DISTINCT FROM
         (OLD.image_id, OLD.tenant_id, OLD.product_id, OLD.object_key,
          OLD.sha256, OLD.detected_mime, OLD.byte_size, OLD.uploaded_by_user_id, OLD.created_at) THEN
        RAISE EXCEPTION 'Product image evidence metadata is immutable';
      END IF;
      IF OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
        RAISE EXCEPTION 'Product image archive history is immutable';
      END IF;
      IF NOT ((OLD.scan_status = 'quarantined' AND NEW.scan_status IN ('clean','rejected'))
              OR OLD.scan_status = NEW.scan_status) THEN
        RAISE EXCEPTION 'Invalid product image scan state transition';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_product_image_metadata_guard
      BEFORE INSERT OR UPDATE OR DELETE ON rinovyx_product_images
      FOR EACH ROW EXECUTE FUNCTION guard_rinovyx_product_image_metadata();

    REVOKE ALL ON FUNCTION guard_rinovyx_product_image_metadata() FROM PUBLIC;

    CREATE FUNCTION rinovyx_transition_product_image_scan(
      p_tenant_id text, p_image_id uuid, p_scan_status varchar
    ) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant_id THEN
        RAISE EXCEPTION 'Product image scan transition requires matching tenant context';
      END IF;
      IF p_scan_status NOT IN ('clean','rejected') THEN
        RAISE EXCEPTION 'Invalid product image scan result';
      END IF;
      UPDATE public.rinovyx_product_images
         SET scan_status = p_scan_status
       WHERE tenant_id = p_tenant_id
         AND image_id = p_image_id
         AND scan_status = 'quarantined';
      RETURN FOUND;
    END;
    $function$;

    DO $media_executor_role$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rinovyx_media_executor') THEN
        RAISE EXCEPTION 'RINOVYX media executor role already exists; refusing to adopt unknown privileges';
      END IF;
      CREATE ROLE infinyx_rinovyx_media_executor
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    END;
    $media_executor_role$;
    GRANT USAGE, CREATE ON SCHEMA public TO infinyx_rinovyx_media_executor;
    GRANT SELECT, UPDATE (scan_status) ON TABLE rinovyx_product_images TO infinyx_rinovyx_media_executor;
    ALTER FUNCTION rinovyx_transition_product_image_scan(text, uuid, varchar)
      OWNER TO infinyx_rinovyx_media_executor;
    REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_media_executor;
    REVOKE ALL ON FUNCTION rinovyx_transition_product_image_scan(text, uuid, varchar) FROM PUBLIC;
    -- Fail closed: the ordinary API role cannot attest that an isolated scanner completed.
    -- A separately authenticated scanner/verifier grant is intentionally not provisioned here.
    REVOKE ALL ON FUNCTION rinovyx_transition_product_image_scan(text, uuid, varchar) FROM infinyx_app;
    REVOKE ALL ON TABLE rinovyx_product_images FROM PUBLIC;
    REVOKE ALL ON TABLE rinovyx_product_images FROM infinyx_app;
    GRANT SELECT, INSERT ON TABLE rinovyx_product_images TO infinyx_app;
    GRANT UPDATE (archived_at) ON TABLE rinovyx_product_images TO infinyx_app;
  `);
};

exports.down = pgm => {
  pgm.sql(`
    REVOKE ALL ON TABLE rinovyx_product_images FROM infinyx_rinovyx_media_executor;
    DROP FUNCTION rinovyx_transition_product_image_scan(text, uuid, varchar);
    DROP TABLE rinovyx_product_images;
    REVOKE USAGE ON SCHEMA public FROM infinyx_rinovyx_media_executor;
    DROP ROLE infinyx_rinovyx_media_executor;
    DROP FUNCTION guard_rinovyx_product_image_metadata();
  `);
};
