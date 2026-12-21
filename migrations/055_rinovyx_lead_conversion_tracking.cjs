exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE customers
      ADD COLUMN IF NOT EXISTS converted_at timestamptz;

    DO $migration$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint
         WHERE conname = 'customers_converted_at_requires_customer'
           AND conrelid = 'customers'::regclass
      ) THEN
        ALTER TABLE customers
          ADD CONSTRAINT customers_converted_at_requires_customer
          CHECK (converted_at IS NULL OR record_type = 'customer');
      END IF;
    END;
    $migration$;

    CREATE INDEX IF NOT EXISTS customers_tenant_conversion_cohort_idx
      ON customers (tenant_id, created_at DESC, converted_at)
      WHERE archived_at IS NULL
        AND (record_type = 'lead' OR converted_at IS NOT NULL);
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 055 is forward-only: rolling back would remove lead-conversion history and its cohort index. Use a separately reviewed forward corrective migration.'
  );
};
