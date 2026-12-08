exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE products ADD CONSTRAINT products_tenant_product_unique UNIQUE (tenant_id, product_id);

    CREATE TABLE orders (
      order_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      customer_id uuid,
      status text NOT NULL DEFAULT 'draft',
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      subtotal_minor_units bigint NOT NULL DEFAULT 0,
      total_minor_units bigint NOT NULL DEFAULT 0,
      notes varchar(1000),
      confirmed_at timestamptz,
      fulfilled_at timestamptz,
      cancelled_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT orders_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
      CONSTRAINT orders_customer_fk FOREIGN KEY (tenant_id, customer_id)
        REFERENCES customers(tenant_id, customer_id) ON DELETE RESTRICT,
      CONSTRAINT orders_status CHECK (status IN ('draft','confirmed','fulfilled','cancelled')),
      CONSTRAINT orders_currency CHECK (currency_code ~ '^[A-Z]{3}$' AND currency_minor_unit_exponent BETWEEN 0 AND 3),
      CONSTRAINT orders_amounts CHECK (subtotal_minor_units >= 0 AND total_minor_units = subtotal_minor_units AND\n        subtotal_minor_units::numeric <= power(10::numeric, 15 + currency_minor_unit_exponent) - 1),
      CONSTRAINT orders_notes_length CHECK (notes IS NULL OR char_length(notes) <= 1000),
      CONSTRAINT orders_lifecycle_timestamps CHECK (
        (status = 'draft' AND confirmed_at IS NULL AND fulfilled_at IS NULL AND cancelled_at IS NULL) OR
        (status = 'confirmed' AND confirmed_at IS NOT NULL AND fulfilled_at IS NULL AND cancelled_at IS NULL) OR
        (status = 'fulfilled' AND confirmed_at IS NOT NULL AND fulfilled_at IS NOT NULL AND cancelled_at IS NULL) OR
        (status = 'cancelled' AND cancelled_at IS NOT NULL AND fulfilled_at IS NULL)
      )
    );
    ALTER TABLE orders ADD CONSTRAINT orders_tenant_order_unique UNIQUE (tenant_id, order_id);

    CREATE TABLE order_items (
      order_item_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      product_id uuid NOT NULL,
      product_name_snapshot varchar(160) NOT NULL,
      sku_snapshot varchar(64),
      quantity integer NOT NULL,
      unit_price_minor_units bigint NOT NULL,
      line_total_minor_units bigint NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT order_items_order_fk FOREIGN KEY (tenant_id, order_id)
        REFERENCES orders(tenant_id, order_id) ON DELETE CASCADE,
      CONSTRAINT order_items_product_fk FOREIGN KEY (tenant_id, product_id)
        REFERENCES products(tenant_id, product_id) ON DELETE RESTRICT,
      CONSTRAINT order_items_quantity CHECK (quantity BETWEEN 1 AND 2147483647),
      CONSTRAINT order_items_price CHECK (unit_price_minor_units >= 0 AND line_total_minor_units >= 0),
      CONSTRAINT order_items_total_exact CHECK (line_total_minor_units::numeric = unit_price_minor_units::numeric * quantity::numeric),
      CONSTRAINT order_items_snapshot CHECK (
        char_length(product_name_snapshot) BETWEEN 1 AND 160 AND
        (sku_snapshot IS NULL OR char_length(sku_snapshot) <= 64) AND
        currency_code ~ '^[A-Z]{3}$' AND currency_minor_unit_exponent BETWEEN 0 AND 3
      ),
      CONSTRAINT order_items_amount_ceiling CHECK (
        unit_price_minor_units <= 9223372036854775807 AND
        line_total_minor_units <= 9223372036854775807
      )
    );

    CREATE INDEX orders_tenant_created_idx ON orders(tenant_id, created_at DESC, order_id DESC);
    CREATE INDEX orders_tenant_status_idx ON orders(tenant_id, status, created_at DESC);
    CREATE INDEX order_items_order_idx ON order_items(tenant_id, order_id, created_at, order_item_id);

    CREATE FUNCTION enforce_order_item_draft_and_snapshot()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    DECLARE order_row orders%ROWTYPE;
    BEGIN
      IF TG_OP = 'DELETE' THEN
        SELECT * INTO order_row FROM orders
         WHERE tenant_id = OLD.tenant_id AND order_id = OLD.order_id FOR UPDATE;
      ELSE
        SELECT * INTO order_row FROM orders
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id FOR UPDATE;
      END IF;
      IF TG_OP = 'DELETE' AND NOT FOUND THEN RETURN OLD; END IF;
      IF NOT FOUND OR order_row.status <> 'draft' THEN
        RAISE EXCEPTION 'Order items can only change while the Order is draft';
      END IF;
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.order_id) IS DISTINCT FROM (OLD.tenant_id, OLD.order_id) THEN
        RAISE EXCEPTION 'Order item cannot be moved between Orders';
      END IF;
      IF (NEW.currency_code, NEW.currency_minor_unit_exponent) IS DISTINCT FROM
         (order_row.currency_code, order_row.currency_minor_unit_exponent) THEN
        RAISE EXCEPTION 'Order item currency must match the Order snapshot';
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER order_items_draft_guard
      BEFORE INSERT OR UPDATE OR DELETE ON order_items
      FOR EACH ROW EXECUTE FUNCTION enforce_order_item_draft_and_snapshot();

    CREATE FUNCTION enforce_order_lifecycle()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF OLD.status <> 'draft' AND
         (NEW.customer_id, NEW.currency_code, NEW.currency_minor_unit_exponent,
          NEW.subtotal_minor_units, NEW.total_minor_units, NEW.notes)
         IS DISTINCT FROM
         (OLD.customer_id, OLD.currency_code, OLD.currency_minor_unit_exponent,
          OLD.subtotal_minor_units, OLD.total_minor_units, OLD.notes) THEN
        RAISE EXCEPTION 'Confirmed Order is immutable except lifecycle transition';
      END IF;
      IF OLD.status = 'draft' AND NEW.status NOT IN ('draft','confirmed','cancelled') THEN
        RAISE EXCEPTION 'Invalid Order lifecycle transition';
      END IF;
      IF OLD.status = 'confirmed' AND NEW.status NOT IN ('confirmed','fulfilled','cancelled') THEN
        RAISE EXCEPTION 'Invalid Order lifecycle transition';
      END IF;
      IF OLD.status IN ('fulfilled','cancelled') AND NEW.status <> OLD.status THEN
        RAISE EXCEPTION 'Terminal Order cannot transition';
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER orders_lifecycle_guard
      BEFORE UPDATE ON orders
      FOR EACH ROW EXECUTE FUNCTION enforce_order_lifecycle();


    CREATE FUNCTION validate_order_item_totals()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    DECLARE
      target_tenant text;
      target_order uuid;
      order_row orders%ROWTYPE;
      items_total numeric;
    BEGIN
      IF TG_TABLE_NAME = 'orders' THEN
        target_tenant := NEW.tenant_id;
        target_order := NEW.order_id;
      ELSIF TG_OP = 'DELETE' THEN
        target_tenant := OLD.tenant_id;
        target_order := OLD.order_id;
      ELSE
        target_tenant := NEW.tenant_id;
        target_order := NEW.order_id;
      END IF;
      SELECT * INTO order_row FROM orders
       WHERE tenant_id = target_tenant AND order_id = target_order;
      IF NOT FOUND THEN RETURN NULL; END IF;
      SELECT COALESCE(sum(line_total_minor_units::numeric), 0)
        INTO items_total FROM order_items
       WHERE tenant_id = target_tenant AND order_id = target_order;
      IF items_total <> order_row.subtotal_minor_units::numeric OR
         order_row.total_minor_units <> order_row.subtotal_minor_units THEN
        RAISE EXCEPTION 'Order totals must equal the exact sum of its item snapshots';
      END IF;
      RETURN NULL;
    END;
    $function$;
    CREATE CONSTRAINT TRIGGER orders_total_consistency
      AFTER INSERT OR UPDATE ON orders
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION validate_order_item_totals();
    CREATE CONSTRAINT TRIGGER order_items_total_consistency
      AFTER INSERT OR UPDATE OR DELETE ON order_items
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION validate_order_item_totals();

    CREATE FUNCTION prevent_store_currency_change_after_orders()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF (OLD.currency_code, OLD.currency_minor_unit_exponent) IS DISTINCT FROM
         (NEW.currency_code, NEW.currency_minor_unit_exponent)
         AND EXISTS (SELECT 1 FROM orders WHERE tenant_id = OLD.id) THEN
        RAISE EXCEPTION 'Store currency is immutable after an Order exists';
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER tenants_currency_immutable_after_orders
      BEFORE UPDATE OF currency_code, currency_minor_unit_exponent ON tenants
      FOR EACH ROW EXECUTE FUNCTION prevent_store_currency_change_after_orders();

    ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
    ALTER TABLE orders FORCE ROW LEVEL SECURITY;
    CREATE POLICY orders_tenant_scope ON orders
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
    ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
    ALTER TABLE order_items FORCE ROW LEVEL SECURITY;
    CREATE POLICY order_items_tenant_scope ON order_items
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON FUNCTION enforce_order_item_draft_and_snapshot() FROM PUBLIC;
    REVOKE ALL ON FUNCTION enforce_order_lifecycle() FROM PUBLIC;\n    REVOKE ALL ON FUNCTION validate_order_item_totals() FROM PUBLIC;
    REVOKE ALL ON FUNCTION prevent_store_currency_change_after_orders() FROM PUBLIC;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE order_items;
    DROP TABLE orders;
    ALTER TABLE products DROP CONSTRAINT products_tenant_product_unique;
    DROP TRIGGER tenants_currency_immutable_after_orders ON tenants;
    DROP FUNCTION prevent_store_currency_change_after_orders();
    DROP FUNCTION enforce_order_lifecycle();\n    DROP FUNCTION validate_order_item_totals();
    DROP FUNCTION enforce_order_item_draft_and_snapshot();
  `);
};
