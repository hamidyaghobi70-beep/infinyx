exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE customers
      ADD CONSTRAINT customers_tenant_customer_unique UNIQUE (tenant_id, customer_id);

    CREATE TABLE customer_follow_ups (
      follow_up_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      customer_id uuid NOT NULL,
      title varchar(160) NOT NULL,
      due_at timestamptz NOT NULL,
      notes varchar(1000),
      status text NOT NULL DEFAULT 'open',
      completed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT customer_follow_ups_customer_fk
        FOREIGN KEY (tenant_id, customer_id)
        REFERENCES customers (tenant_id, customer_id) ON DELETE CASCADE,
      CONSTRAINT customer_follow_ups_title_shape
        CHECK (title = btrim(title) AND char_length(title) BETWEEN 1 AND 160),
      CONSTRAINT customer_follow_ups_notes_length
        CHECK (notes IS NULL OR char_length(notes) <= 1000),
      CONSTRAINT customer_follow_ups_status
        CHECK (status IN ('open', 'completed', 'cancelled')),
      CONSTRAINT customer_follow_ups_completion_state
        CHECK ((status = 'completed' AND completed_at IS NOT NULL)
            OR (status <> 'completed' AND completed_at IS NULL))
    );

    CREATE INDEX customer_follow_ups_due_open_idx
      ON customer_follow_ups (tenant_id, due_at ASC, follow_up_id ASC)
      WHERE status = 'open';

    CREATE INDEX customer_follow_ups_customer_idx
      ON customer_follow_ups (tenant_id, customer_id, due_at DESC);

    ALTER TABLE customer_follow_ups ENABLE ROW LEVEL SECURITY;
    ALTER TABLE customer_follow_ups FORCE ROW LEVEL SECURITY;
    CREATE POLICY customer_follow_ups_tenant_scope ON customer_follow_ups
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE customer_follow_ups;
    ALTER TABLE customers DROP CONSTRAINT customers_tenant_customer_unique;
  `);
};
