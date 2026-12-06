exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE marketing_campaigns (
      campaign_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      name varchar(160) NOT NULL,
      objective varchar(500) NOT NULL,
      channel text NOT NULL,
      status text NOT NULL DEFAULT 'draft',
      source_code varchar(32) NOT NULL,
      content_draft varchar(10000),
      starts_at timestamptz,
      ends_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT marketing_campaigns_tenant_fk
        FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
      CONSTRAINT marketing_campaigns_tenant_id_unique UNIQUE (tenant_id, campaign_id),
      CONSTRAINT marketing_campaigns_name_shape
        CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 160),
      CONSTRAINT marketing_campaigns_objective_shape
        CHECK (objective = btrim(objective) AND char_length(objective) BETWEEN 1 AND 500),
      CONSTRAINT marketing_campaigns_channel
        CHECK (channel IN ('instagram', 'website', 'referral', 'offline', 'other')),
      CONSTRAINT marketing_campaigns_status
        CHECK (status IN ('draft', 'active', 'paused', 'completed')),
      CONSTRAINT marketing_campaigns_source_code_shape
        CHECK (source_code ~ '^[A-Z0-9]{6,32}$'),
      CONSTRAINT marketing_campaigns_content_length
        CHECK (content_draft IS NULL OR char_length(content_draft) <= 10000),
      CONSTRAINT marketing_campaigns_dates
        CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
    );

    CREATE UNIQUE INDEX marketing_campaigns_tenant_source_unique
      ON marketing_campaigns (tenant_id, source_code);
    CREATE INDEX marketing_campaigns_tenant_created_idx
      ON marketing_campaigns (tenant_id, created_at DESC, campaign_id DESC);

    ALTER TABLE marketing_campaigns ENABLE ROW LEVEL SECURITY;
    ALTER TABLE marketing_campaigns FORCE ROW LEVEL SECURITY;
    CREATE POLICY marketing_campaigns_tenant_scope ON marketing_campaigns
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE customers
      ADD COLUMN campaign_id uuid;
    ALTER TABLE customers
      ADD CONSTRAINT customers_campaign_fk
      FOREIGN KEY (tenant_id, campaign_id)
      REFERENCES marketing_campaigns (tenant_id, campaign_id) ON DELETE RESTRICT;

    ALTER TABLE orders
      ADD COLUMN campaign_id uuid;
    ALTER TABLE orders
      ADD CONSTRAINT orders_campaign_fk
      FOREIGN KEY (tenant_id, campaign_id)
      REFERENCES marketing_campaigns (tenant_id, campaign_id) ON DELETE RESTRICT;

    CREATE INDEX customers_tenant_campaign_idx
      ON customers (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;
    CREATE INDEX orders_tenant_campaign_idx
      ON orders (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS orders_tenant_campaign_idx;
    DROP INDEX IF EXISTS customers_tenant_campaign_idx;
    ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_campaign_fk;
    ALTER TABLE orders DROP COLUMN IF EXISTS campaign_id;
    ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_campaign_fk;
    ALTER TABLE customers DROP COLUMN IF EXISTS campaign_id;
    DROP TABLE IF EXISTS marketing_campaigns;
  `);
};
