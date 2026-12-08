exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE order_items
      ADD COLUMN category_slug_snapshot varchar(64);

    UPDATE order_items oi
       SET category_slug_snapshot = p.category_slug
      FROM products p
     WHERE p.tenant_id = oi.tenant_id
       AND p.product_id = oi.product_id
       AND oi.category_slug_snapshot IS NULL;

    UPDATE order_items
       SET category_slug_snapshot = 'other'
     WHERE category_slug_snapshot IS NULL;

    ALTER TABLE order_items
      ALTER COLUMN category_slug_snapshot SET NOT NULL,
      ALTER COLUMN category_slug_snapshot SET DEFAULT 'other',
      ADD CONSTRAINT order_items_category_snapshot_fk
        FOREIGN KEY (category_slug_snapshot)
        REFERENCES rinovyx_product_categories(slug);

    CREATE TABLE rinovyx_commission_category_rates (
      category_slug varchar(64) NOT NULL
        REFERENCES rinovyx_product_categories(slug),
      rate_bps integer NOT NULL,
      policy_version integer NOT NULL,
      effective_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (category_slug, policy_version),
      CONSTRAINT rinovyx_commission_category_rate_range
        CHECK (rate_bps BETWEEN 0 AND 10000),
      CONSTRAINT rinovyx_commission_category_policy_version
        CHECK (policy_version > 0)
    );

    INSERT INTO rinovyx_commission_category_rates
      (category_slug, rate_bps, policy_version) VALUES
      ('apparel', 700, 1),
      ('jewelry-accessories', 700, 1),
      ('handicrafts-art', 700, 1),
      ('beauty-personal-care', 600, 1),
      ('home-kitchen-decor', 600, 1),
      ('toys-kids', 600, 1),
      ('books-stationery', 600, 1),
      ('food-grocery', 500, 1),
      ('tools-equipment-parts', 500, 1),
      ('mobile-computer-accessories', 500, 1),
      ('consumer-electronics', 350, 1),
      ('sports-leisure', 600, 1),
      ('custom-gifts', 700, 1),
      ('automotive-motorcycle', 300, 1),
      ('home-appliances', 300, 1),
      ('furniture-bedding', 400, 1),
      ('building-decoration', 400, 1),
      ('flowers-plants', 500, 1),
      ('pets', 500, 1),
      ('agriculture', 300, 1),
      ('medical-equipment', 300, 1),
      ('office-equipment', 400, 1),
      ('music-arts', 600, 1),
      ('games-entertainment', 600, 1),
      ('fragrance', 700, 1),
      ('digital-goods', 800, 1),
      ('services', 800, 1),
      ('travel-outdoor', 500, 1),
      ('other', 500, 1);

    ALTER TABLE rinovyx_commission_category_rates ENABLE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_commission_category_rates_read
      ON rinovyx_commission_category_rates
      FOR SELECT USING (true);
    GRANT SELECT ON rinovyx_commission_category_rates TO infinyx_app;

    CREATE FUNCTION reject_rinovyx_commission_category_rate_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX category commission rates are immutable';
    END;
    $function$;

    CREATE TRIGGER rinovyx_commission_category_rates_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_commission_category_rates
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_commission_category_rate_mutation();

    ALTER TABLE rinovyx_commission_assessments
      ADD COLUMN commission_policy_version integer,
      ADD COLUMN category_breakdown jsonb;

    UPDATE rinovyx_commission_assessments
       SET category_breakdown = '[]'::jsonb
     WHERE category_breakdown IS NULL;

    ALTER TABLE rinovyx_commission_assessments
      ALTER COLUMN category_breakdown SET DEFAULT '[]'::jsonb,
      ALTER COLUMN category_breakdown SET NOT NULL;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 044 is forward-only: rolling back would remove immutable commission policy history and order category snapshots.'
  );
};
