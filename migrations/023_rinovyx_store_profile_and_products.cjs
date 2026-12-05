exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE tenants
      ADD COLUMN business_description varchar(500),
      ADD COLUMN public_business_email varchar(254),
      ADD COLUMN public_business_phone varchar(32),
      ADD COLUMN website_url varchar(2048),
      ADD COLUMN timezone text NOT NULL DEFAULT 'UTC',
      ADD COLUMN currency_code varchar(3),
      ADD COLUMN currency_minor_unit_exponent smallint;

    ALTER TABLE tenants
      ADD CONSTRAINT tenants_business_description_length
        CHECK (business_description IS NULL OR char_length(business_description) <= 500),
      ADD CONSTRAINT tenants_public_email_shape
        CHECK (public_business_email IS NULL OR
          (char_length(public_business_email) BETWEEN 3 AND 254 AND
           public_business_email = btrim(public_business_email) AND
           public_business_email ~ '^[^[:space:]@]+@[^[:space:]@]+\\.[^[:space:]@]+$')),
      ADD CONSTRAINT tenants_public_phone_shape
        CHECK (public_business_phone IS NULL OR
          (char_length(public_business_phone) BETWEEN 1 AND 32 AND
           public_business_phone = btrim(public_business_phone))),
      ADD CONSTRAINT tenants_website_url_shape
        CHECK (website_url IS NULL OR
          (char_length(website_url) BETWEEN 8 AND 2048 AND
           website_url = btrim(website_url) AND
           website_url ~* '^https?://[^[:space:]]+$')),
      ADD CONSTRAINT tenants_timezone_length
        CHECK (char_length(timezone) BETWEEN 1 AND 128),
      ADD CONSTRAINT tenants_currency_pair
        CHECK ((currency_code IS NULL AND currency_minor_unit_exponent IS NULL) OR
               (currency_code IS NOT NULL AND currency_minor_unit_exponent IS NOT NULL AND
                currency_code ~ '^[A-Z]{3});

    CREATE FUNCTION validate_store_timezone()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $function$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone) THEN
        RAISE EXCEPTION 'Store timezone must be a valid IANA timezone identifier';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER tenants_timezone_valid
      BEFORE INSERT OR UPDATE OF timezone ON tenants
      FOR EACH ROW EXECUTE FUNCTION validate_store_timezone();

    CREATE TABLE products (
      product_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      name varchar(160) NOT NULL,
      description varchar(2000),
      sku varchar(64),
      price_minor_units bigint NOT NULL,
      archived_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT products_tenant_fk
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE,
      CONSTRAINT products_name_shape
        CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 160),
      CONSTRAINT products_description_length
        CHECK (description IS NULL OR char_length(description) <= 2000),
      CONSTRAINT products_sku_shape
        CHECK (sku IS NULL OR
          (sku = btrim(sku) AND char_length(sku) BETWEEN 1 AND 64)),
      CONSTRAINT products_price_nonnegative
        CHECK (price_minor_units >= 0),
      CONSTRAINT products_price_signed_64_ceiling
        CHECK (price_minor_units <= 9223372036854775807)
    );

    CREATE FUNCTION validate_product_store_price()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $function$
    DECLARE
      store_exponent smallint;
      maximum_minor_units numeric;
    BEGIN
      SELECT currency_minor_unit_exponent
        INTO store_exponent
        FROM tenants
       WHERE id = NEW.tenant_id
       FOR SHARE;
      IF store_exponent IS NULL THEN
        RAISE EXCEPTION 'Store currency must be selected before creating Products';
      END IF;
      maximum_minor_units := 999999999999999::numeric *
        power(10::numeric, store_exponent) +
        (power(10::numeric, store_exponent) - 1);
      IF NEW.price_minor_units::numeric > maximum_minor_units THEN
        RAISE EXCEPTION 'Product price exceeds the Store currency amount limit';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER products_store_price_valid
      BEFORE INSERT OR UPDATE OF tenant_id, price_minor_units ON products
      FOR EACH ROW EXECUTE FUNCTION validate_product_store_price();

    CREATE INDEX products_tenant_active_created_idx
      ON products (tenant_id, created_at DESC)
      WHERE archived_at IS NULL;

    CREATE UNIQUE INDEX products_tenant_sku_ci_unique
      ON products (tenant_id, lower(btrim(sku)))
      WHERE sku IS NOT NULL;

    ALTER TABLE products ENABLE ROW LEVEL SECURITY;
    ALTER TABLE products FORCE ROW LEVEL SECURITY;
    CREATE POLICY products_tenant_scope ON products
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    CREATE FUNCTION prevent_store_currency_change_after_products()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $function$
    BEGIN
      IF (OLD.currency_code, OLD.currency_minor_unit_exponent)
           IS DISTINCT FROM
         (NEW.currency_code, NEW.currency_minor_unit_exponent)
         AND EXISTS (SELECT 1 FROM products WHERE tenant_id = OLD.id) THEN
        RAISE EXCEPTION 'Store currency is immutable after a Product exists';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER tenants_currency_immutable_after_products
      BEFORE UPDATE OF currency_code, currency_minor_unit_exponent ON tenants
      FOR EACH ROW EXECUTE FUNCTION prevent_store_currency_change_after_products();

    REVOKE ALL ON FUNCTION prevent_store_currency_change_after_products() FROM PUBLIC;
    REVOKE ALL ON FUNCTION validate_store_timezone() FROM PUBLIC;
    REVOKE ALL ON FUNCTION validate_product_store_price() FROM PUBLIC;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER products_store_price_valid ON products;
    DROP FUNCTION validate_product_store_price();
    DROP TRIGGER tenants_timezone_valid ON tenants;
    DROP FUNCTION validate_store_timezone();
    DROP TRIGGER tenants_currency_immutable_after_products ON tenants;
    DROP FUNCTION prevent_store_currency_change_after_products();
    DROP TABLE products;
    ALTER TABLE tenants
      DROP CONSTRAINT tenants_currency_pair,
      DROP CONSTRAINT tenants_timezone_length,
      DROP CONSTRAINT tenants_website_url_shape,
      DROP CONSTRAINT tenants_public_phone_shape,
      DROP CONSTRAINT tenants_public_email_shape,
      DROP CONSTRAINT tenants_business_description_length,
      DROP COLUMN currency_minor_unit_exponent,
      DROP COLUMN currency_code,
      DROP COLUMN timezone,
      DROP COLUMN website_url,
      DROP COLUMN public_business_phone,
      DROP COLUMN public_business_email,
      DROP COLUMN business_description;
  `);
};
 AND
                currency_minor_unit_exponent BETWEEN 0 AND 3));

    CREATE TABLE products (
      product_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      name varchar(160) NOT NULL,
      description varchar(2000),
      sku varchar(64),
      price_minor_units bigint NOT NULL,
      archived_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT products_tenant_fk
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE,
      CONSTRAINT products_name_shape
        CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 160),
      CONSTRAINT products_description_length
        CHECK (description IS NULL OR char_length(description) <= 2000),
      CONSTRAINT products_sku_shape
        CHECK (sku IS NULL OR
          (sku = btrim(sku) AND char_length(sku) BETWEEN 1 AND 64)),
      CONSTRAINT products_price_nonnegative
        CHECK (price_minor_units >= 0),
      CONSTRAINT products_price_signed_64_ceiling
        CHECK (price_minor_units <= 9223372036854775807)
    );

    CREATE INDEX products_tenant_active_created_idx
      ON products (tenant_id, created_at DESC)
      WHERE archived_at IS NULL;

    CREATE UNIQUE INDEX products_tenant_sku_ci_unique
      ON products (tenant_id, lower(btrim(sku)))
      WHERE sku IS NOT NULL;

    ALTER TABLE products ENABLE ROW LEVEL SECURITY;
    ALTER TABLE products FORCE ROW LEVEL SECURITY;
    CREATE POLICY products_tenant_scope ON products
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    CREATE FUNCTION prevent_store_currency_change_after_products()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $function$
    BEGIN
      IF (OLD.currency_code, OLD.currency_minor_unit_exponent)
           IS DISTINCT FROM
         (NEW.currency_code, NEW.currency_minor_unit_exponent)
         AND EXISTS (SELECT 1 FROM products WHERE tenant_id = OLD.id) THEN
        RAISE EXCEPTION 'Store currency is immutable after a Product exists';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER tenants_currency_immutable_after_products
      BEFORE UPDATE OF currency_code, currency_minor_unit_exponent ON tenants
      FOR EACH ROW EXECUTE FUNCTION prevent_store_currency_change_after_products();

    REVOKE ALL ON FUNCTION prevent_store_currency_change_after_products() FROM PUBLIC;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER tenants_currency_immutable_after_products ON tenants;
    DROP FUNCTION prevent_store_currency_change_after_products();
    DROP TABLE products;
    ALTER TABLE tenants
      DROP CONSTRAINT tenants_currency_pair,
      DROP CONSTRAINT tenants_timezone_length,
      DROP CONSTRAINT tenants_website_url_shape,
      DROP CONSTRAINT tenants_public_phone_shape,
      DROP CONSTRAINT tenants_public_email_shape,
      DROP CONSTRAINT tenants_business_description_length,
      DROP COLUMN currency_minor_unit_exponent,
      DROP COLUMN currency_code,
      DROP COLUMN timezone,
      DROP COLUMN website_url,
      DROP COLUMN public_business_phone,
      DROP COLUMN public_business_email,
      DROP COLUMN business_description;
  `);
};
