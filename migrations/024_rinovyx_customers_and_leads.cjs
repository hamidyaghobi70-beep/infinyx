exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE customers (
      customer_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      record_type text NOT NULL,
      name varchar(160) NOT NULL,
      email varchar(254),
      phone varchar(32),
      source text NOT NULL DEFAULT 'unknown',
      notes varchar(1000),
      archived_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT customers_tenant_fk
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE,
      CONSTRAINT customers_record_type
        CHECK (record_type IN ('lead', 'customer')),
      CONSTRAINT customers_name_shape
        CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 160),
      CONSTRAINT customers_email_shape
        CHECK (email IS NULL OR
          (char_length(email) BETWEEN 3 AND 254 AND email = btrim(email))),
      CONSTRAINT customers_phone_shape
        CHECK (phone IS NULL OR
          (char_length(phone) BETWEEN 1 AND 32 AND phone = btrim(phone))),
      CONSTRAINT customers_source_shape
        CHECK (source IN ('manual', 'instagram', 'website', 'referral', 'other', 'unknown')),
      CONSTRAINT customers_notes_length
        CHECK (notes IS NULL OR char_length(notes) <= 1000)
    );

    CREATE INDEX customers_tenant_active_created_idx
      ON customers (tenant_id, created_at DESC, customer_id DESC)
      WHERE archived_at IS NULL;

    ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
    ALTER TABLE customers FORCE ROW LEVEL SECURITY;
    CREATE POLICY customers_tenant_scope ON customers
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  `);
};

exports.down = (pgm) => {
  pgm.sql('DROP TABLE customers;');
};
