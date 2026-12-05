exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(\`
    CREATE TABLE rinovyx_commission_disputes (
      dispute_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      assessment_id uuid NOT NULL,
      statement_id uuid,
      submitted_by_user_id uuid NOT NULL,
      reason_code text NOT NULL,
      description varchar(2000) NOT NULL,
      evidence_reference varchar(500),
      prior_assessment_state text NOT NULL,
      prior_statement_state text,
      state text NOT NULL DEFAULT 'submitted',
      reviewed_by_user_id uuid,
      review_reason varchar(1000),
      submitted_at timestamptz NOT NULL DEFAULT now(),
      reviewed_at timestamptz,
      CONSTRAINT rinovyx_dispute_assessment_fk
        FOREIGN KEY (tenant_id, assessment_id)
        REFERENCES rinovyx_commission_assessments(tenant_id, assessment_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_dispute_statement_fk
        FOREIGN KEY (tenant_id, statement_id)
        REFERENCES rinovyx_daily_settlement_statements(tenant_id, statement_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_dispute_reason
        CHECK (reason_code IN ('order_cancelled','order_refunded','duplicate_order','incorrect_attribution','incorrect_amount','other')),
      CONSTRAINT rinovyx_dispute_description
        CHECK (char_length(btrim(description)) BETWEEN 20 AND 2000),
      CONSTRAINT rinovyx_dispute_evidence
        CHECK (evidence_reference IS NULL OR char_length(evidence_reference) <= 500),
      CONSTRAINT rinovyx_dispute_prior_state
        CHECK (prior_assessment_state IN ('payable') AND
          (prior_statement_state IS NULL OR prior_statement_state IN ('open','closed','overdue'))),
      CONSTRAINT rinovyx_dispute_state
        CHECK (state IN ('submitted','approved','rejected')),
      CONSTRAINT rinovyx_dispute_review_shape
        CHECK (
          (state = 'submitted' AND reviewed_by_user_id IS NULL AND reviewed_at IS NULL AND review_reason IS NULL) OR
          (state IN ('approved','rejected') AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL)
        ),
      CONSTRAINT rinovyx_dispute_tenant_id_unique UNIQUE (tenant_id, dispute_id)
    );

    ALTER TABLE rinovyx_commission_disputes ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_commission_disputes FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_commission_disputes_tenant_scope
      ON rinovyx_commission_disputes
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    CREATE UNIQUE INDEX rinovyx_one_active_dispute_per_assessment
      ON rinovyx_commission_disputes(tenant_id, assessment_id)
      WHERE state IN ('submitted','approved');
    CREATE INDEX rinovyx_disputes_tenant_state_idx
      ON rinovyx_commission_disputes(tenant_id, state, submitted_at DESC);
    CREATE INDEX rinovyx_disputes_statement_idx
      ON rinovyx_commission_disputes(tenant_id, statement_id, state)
      WHERE statement_id IS NOT NULL;
  \`);
};

exports.down = pgm => {
  pgm.sql(\`
    DROP INDEX IF EXISTS rinovyx_disputes_statement_idx;
    DROP INDEX IF EXISTS rinovyx_disputes_tenant_state_idx;
    DROP INDEX IF EXISTS rinovyx_one_active_dispute_per_assessment;
    DROP TABLE IF EXISTS rinovyx_commission_disputes;
  \`);
};
