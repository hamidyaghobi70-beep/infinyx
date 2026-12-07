exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(\`
    CREATE TABLE rinovyx_ai_opportunities (
      opportunity_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      source text NOT NULL,
      source_id varchar(256) NOT NULL,
      profile_url varchar(2048) NOT NULL,
      display_name varchar(160),
      score smallint NOT NULL,
      disposition text NOT NULL,
      reason_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
      observed_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT rinovyx_ai_opportunities_tenant_fk
        FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
      CONSTRAINT rinovyx_ai_opportunities_source
        CHECK (source IN ('instagram')),
      CONSTRAINT rinovyx_ai_opportunities_source_id_shape
        CHECK (source_id = btrim(source_id) AND char_length(source_id) BETWEEN 1 AND 256),
      CONSTRAINT rinovyx_ai_opportunities_profile_url
        CHECK (profile_url ~ '^https://(www\\.)?instagram\\.com/[^[:space:]]+$'),
      CONSTRAINT rinovyx_ai_opportunities_display_name_length
        CHECK (display_name IS NULL OR char_length(display_name) <= 160),
      CONSTRAINT rinovyx_ai_opportunities_score
        CHECK (score BETWEEN 0 AND 100),
      CONSTRAINT rinovyx_ai_opportunities_disposition
        CHECK (disposition IN ('qualified', 'review')),
      CONSTRAINT rinovyx_ai_opportunities_reason_codes
        CHECK (jsonb_typeof(reason_codes) = 'array' AND jsonb_array_length(reason_codes) <= 8),
      CONSTRAINT rinovyx_ai_opportunities_tenant_source_unique
        UNIQUE (tenant_id, source, source_id)
    );

    CREATE INDEX rinovyx_ai_opportunities_tenant_priority_idx
      ON rinovyx_ai_opportunities (tenant_id, score DESC, observed_at DESC)
      WHERE disposition = 'qualified';
    CREATE INDEX rinovyx_ai_opportunities_tenant_review_idx
      ON rinovyx_ai_opportunities (tenant_id, observed_at DESC)
      WHERE disposition = 'review';

    ALTER TABLE rinovyx_ai_opportunities ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_ai_opportunities FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ai_opportunities_tenant_scope
      ON rinovyx_ai_opportunities
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  \`);
};

exports.down = (pgm) => {
  pgm.sql('DROP TABLE rinovyx_ai_opportunities;');
};
