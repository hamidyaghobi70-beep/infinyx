exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE customers
      ADD COLUMN converted_at timestamptz;

    ALTER TABLE customers
      ADD CONSTRAINT customers_converted_at_requires_customer
      CHECK (converted_at IS NULL OR record_type = 'customer');

    CREATE INDEX customers_tenant_conversion_cohort_idx
      ON customers (tenant_id, created_at DESC, converted_at)
      WHERE archived_at IS NULL
        AND (record_type = 'lead' OR converted_at IS NOT NULL);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS customers_tenant_conversion_cohort_idx;
    ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_converted_at_requires_customer;
    ALTER TABLE customers DROP COLUMN IF EXISTS converted_at;
  `);
};
