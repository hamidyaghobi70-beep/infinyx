exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    -- Bind buyers only through the trusted internal OIDC/session identity.
    ALTER TABLE customers ADD COLUMN buyer_user_id uuid;
    ALTER TABLE customers
      ADD CONSTRAINT customers_buyer_user_fk
        FOREIGN KEY (buyer_user_id) REFERENCES users(id) ON DELETE RESTRICT,
      ADD CONSTRAINT customers_buyer_record_type
        CHECK (buyer_user_id IS NULL OR record_type = 'customer');
    CREATE UNIQUE INDEX customers_tenant_buyer_user_unique
      ON customers (tenant_id, buyer_user_id)
      WHERE buyer_user_id IS NOT NULL;
    CREATE FUNCTION prevent_rinovyx_customer_buyer_identity_rewrite()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.buyer_user_id IS NOT NULL THEN
          RAISE EXCEPTION 'Verified buyer identity may only be bound by the trusted referral intake';
        END IF;
        RETURN NEW;
      END IF;
      IF OLD.buyer_user_id IS NULL AND NEW.buyer_user_id IS NOT NULL
         AND current_setting('app.buyer_identity_binding_user_id', true) IS DISTINCT FROM NEW.buyer_user_id::text THEN
        RAISE EXCEPTION 'Buyer identity binding requires the trusted referral intake context';
      END IF;
      IF OLD.buyer_user_id IS NOT NULL
         AND NEW.buyer_user_id IS DISTINCT FROM OLD.buyer_user_id THEN
        RAISE EXCEPTION 'Verified buyer identity binding is immutable';
      END IF;
      IF OLD.buyer_user_id IS NULL AND NEW.buyer_user_id IS NOT NULL
         AND NEW.record_type <> 'customer' THEN
        RAISE EXCEPTION 'Only customer records can be bound to a buyer identity';
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER customers_buyer_identity_immutable
      BEFORE INSERT OR UPDATE ON customers
      FOR EACH ROW EXECUTE FUNCTION prevent_rinovyx_customer_buyer_identity_rewrite();
    REVOKE ALL ON FUNCTION prevent_rinovyx_customer_buyer_identity_rewrite() FROM PUBLIC;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS customers_buyer_identity_immutable ON customers;
    DROP FUNCTION IF EXISTS prevent_rinovyx_customer_buyer_identity_rewrite();
    DROP INDEX IF EXISTS customers_tenant_buyer_user_unique;
    ALTER TABLE customers
      DROP CONSTRAINT IF EXISTS customers_buyer_record_type,
      DROP CONSTRAINT IF EXISTS customers_buyer_user_fk,
      DROP COLUMN IF EXISTS buyer_user_id;
  `);
};
