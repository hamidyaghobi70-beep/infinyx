exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE rinovyx_customer_attributions (
      attribution_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      customer_id uuid NOT NULL,
      campaign_id uuid,
      referral_event_id uuid NOT NULL,
      referred_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT rinovyx_customer_attributions_tenant_fk
        FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_customer_attributions_customer_fk
        FOREIGN KEY (tenant_id, customer_id)
        REFERENCES customers(tenant_id, customer_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_customer_attributions_campaign_fk
        FOREIGN KEY (tenant_id, campaign_id)
        REFERENCES marketing_campaigns(tenant_id, campaign_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_customer_attributions_window
        CHECK (expires_at = referred_at + interval '720 hours'),
      CONSTRAINT rinovyx_customer_attributions_identity_unique
        UNIQUE (tenant_id, attribution_id, customer_id, referred_at, expires_at),
      CONSTRAINT rinovyx_customer_attributions_event_unique
        UNIQUE (tenant_id, referral_event_id)
    );

    CREATE INDEX rinovyx_customer_attributions_customer_latest_idx
      ON rinovyx_customer_attributions
      (tenant_id, customer_id, referred_at DESC, attribution_id DESC);

    ALTER TABLE rinovyx_customer_attributions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_customer_attributions FORCE ROW LEVEL SECURITY;
    GRANT SELECT ON TABLE rinovyx_customer_attributions TO infinyx_app;
    CREATE POLICY rinovyx_customer_attributions_tenant_scope
      ON rinovyx_customer_attributions
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    CREATE FUNCTION prevent_rinovyx_attribution_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'Customer attribution records are append-only';
    END;
    $function$;

    CREATE TRIGGER rinovyx_customer_attributions_append_only
      BEFORE UPDATE OR DELETE ON rinovyx_customer_attributions
      FOR EACH ROW EXECUTE FUNCTION prevent_rinovyx_attribution_mutation();

    ALTER TABLE orders
      ADD COLUMN attribution_id uuid,
      ADD COLUMN attribution_referred_at timestamptz,
      ADD COLUMN attribution_expires_at timestamptz,
      ADD COLUMN attribution_qualified_at timestamptz;

    ALTER TABLE orders
      ADD CONSTRAINT orders_attribution_snapshot_shape
      CHECK (
        (attribution_id IS NULL AND attribution_referred_at IS NULL AND
         attribution_expires_at IS NULL AND attribution_qualified_at IS NULL)
        OR
        (attribution_id IS NOT NULL AND attribution_referred_at IS NOT NULL AND
         attribution_expires_at IS NOT NULL AND attribution_qualified_at IS NOT NULL)
      );

    ALTER TABLE orders
      ADD CONSTRAINT orders_attribution_window
      CHECK (
        attribution_id IS NULL OR
        (customer_id IS NOT NULL AND
         attribution_qualified_at >= attribution_referred_at AND
         attribution_qualified_at < attribution_expires_at)
      );

    ALTER TABLE orders
      ADD CONSTRAINT orders_attribution_provenance_fk
      FOREIGN KEY (
        tenant_id, attribution_id, customer_id,
        attribution_referred_at, attribution_expires_at
      )
      REFERENCES rinovyx_customer_attributions (
        tenant_id, attribution_id, customer_id, referred_at, expires_at
      ) ON DELETE RESTRICT;

    CREATE INDEX orders_tenant_attribution_idx
      ON orders (tenant_id, attribution_id)
      WHERE attribution_id IS NOT NULL;

    CREATE FUNCTION prevent_rinovyx_order_attribution_rewrite()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    DECLARE
      expected_campaign_id uuid;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.attribution_id IS NOT NULL THEN
          RAISE EXCEPTION 'Order attribution must be assigned during confirmation';
        END IF;
        RETURN NEW;
      END IF;

      IF OLD.attribution_id IS NOT NULL AND
         (NEW.attribution_id, NEW.attribution_referred_at,
          NEW.attribution_expires_at, NEW.attribution_qualified_at, NEW.campaign_id)
         IS DISTINCT FROM
         (OLD.attribution_id, OLD.attribution_referred_at,
          OLD.attribution_expires_at, OLD.attribution_qualified_at, OLD.campaign_id) THEN
        RAISE EXCEPTION 'Order attribution snapshot is immutable once assigned';
      END IF;

      IF (NEW.attribution_id, NEW.attribution_referred_at,
          NEW.attribution_expires_at, NEW.attribution_qualified_at)
         IS DISTINCT FROM
         (OLD.attribution_id, OLD.attribution_referred_at,
          OLD.attribution_expires_at, OLD.attribution_qualified_at) THEN
        IF OLD.attribution_id IS NOT NULL THEN
          RAISE EXCEPTION 'Order attribution snapshot is immutable once assigned';
        END IF;

        -- The only permitted first assignment is the atomic draft -> confirmed
        -- transition. The qualification instant must be the same DB timestamp
        -- persisted as confirmed_at, and cannot be supplied as a backdated value.
        IF OLD.status <> 'draft' OR NEW.status <> 'confirmed' OR
           NEW.attribution_id IS NULL OR NEW.confirmed_at IS NULL OR
           NEW.attribution_qualified_at IS DISTINCT FROM NEW.confirmed_at OR
           NEW.confirmed_at < clock_timestamp() - interval '5 seconds' OR
           NEW.confirmed_at > clock_timestamp() THEN
          RAISE EXCEPTION 'Order attribution may only be snapshotted during live confirmation';
        END IF;

        SELECT campaign_id INTO expected_campaign_id
          FROM rinovyx_customer_attributions
         WHERE tenant_id = NEW.tenant_id
           AND attribution_id = NEW.attribution_id
           AND customer_id = NEW.customer_id
           AND referred_at = NEW.attribution_referred_at
           AND expires_at = NEW.attribution_expires_at;
        IF NOT FOUND OR expected_campaign_id IS DISTINCT FROM NEW.campaign_id THEN
          RAISE EXCEPTION 'Order campaign must match its immutable referral attribution';
        END IF;
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER orders_attribution_snapshot_immutable
      BEFORE INSERT OR UPDATE ON orders
      FOR EACH ROW EXECUTE FUNCTION prevent_rinovyx_order_attribution_rewrite();

    REVOKE ALL ON FUNCTION prevent_rinovyx_attribution_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION prevent_rinovyx_order_attribution_rewrite() FROM PUBLIC;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS orders_attribution_snapshot_immutable ON orders;
    DROP FUNCTION IF EXISTS prevent_rinovyx_order_attribution_rewrite();
    DROP INDEX IF EXISTS orders_tenant_attribution_idx;
    ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_attribution_provenance_fk;
    ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_attribution_window;
    ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_attribution_snapshot_shape;
    ALTER TABLE orders
      DROP COLUMN IF EXISTS attribution_qualified_at,
      DROP COLUMN IF EXISTS attribution_expires_at,
      DROP COLUMN IF EXISTS attribution_referred_at,
      DROP COLUMN IF EXISTS attribution_id;
    DROP TRIGGER IF EXISTS rinovyx_customer_attributions_append_only ON rinovyx_customer_attributions;
    DROP FUNCTION IF EXISTS prevent_rinovyx_attribution_mutation();
    DROP TABLE IF EXISTS rinovyx_customer_attributions;
  `);
};
