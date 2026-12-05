exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE rinovyx_commission_assessments (
      assessment_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      order_id uuid NOT NULL,
      campaign_id uuid,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      eligible_net_minor_units bigint NOT NULL,
      rate_bps integer NOT NULL,
      commission_minor_units bigint NOT NULL,
      settlement_date date NOT NULL,
      state text NOT NULL DEFAULT 'payable',
      assessed_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT rinovyx_assessment_order_fk
        FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_assessment_campaign_fk
        FOREIGN KEY (tenant_id, campaign_id) REFERENCES marketing_campaigns(tenant_id, campaign_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_assessment_order_unique UNIQUE (tenant_id, order_id),
      CONSTRAINT rinovyx_assessment_tenant_id_unique UNIQUE (tenant_id, assessment_id),
      CONSTRAINT rinovyx_assessment_currency CHECK (currency_code ~ '^[A-Z]{3}$' AND currency_minor_unit_exponent BETWEEN 0 AND 3),
      CONSTRAINT rinovyx_assessment_amounts CHECK (eligible_net_minor_units >= 0 AND commission_minor_units >= 0),
      CONSTRAINT rinovyx_assessment_rate CHECK (rate_bps BETWEEN 0 AND 10000),
      CONSTRAINT rinovyx_assessment_state CHECK (state IN ('payable','disputed','reversed'))
    );

    CREATE TABLE rinovyx_daily_settlement_statements (
      statement_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      settlement_date date NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      gross_commission_minor_units bigint NOT NULL DEFAULT 0,
      adjustment_minor_units bigint NOT NULL DEFAULT 0,
      amount_due_minor_units bigint NOT NULL DEFAULT 0,
      state text NOT NULL DEFAULT 'open',
      closed_at timestamptz,
      settled_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT rinovyx_statement_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
      CONSTRAINT rinovyx_statement_unique UNIQUE (tenant_id, settlement_date, currency_code),
      CONSTRAINT rinovyx_statement_tenant_id_unique UNIQUE (tenant_id, statement_id),
      CONSTRAINT rinovyx_statement_currency CHECK (currency_code ~ '^[A-Z]{3}$' AND currency_minor_unit_exponent BETWEEN 0 AND 3),
      CONSTRAINT rinovyx_statement_amounts CHECK (gross_commission_minor_units >= 0 AND amount_due_minor_units >= 0),
      CONSTRAINT rinovyx_statement_state CHECK (state IN ('open','closed','settled','overdue','disputed'))
    );

    CREATE TABLE rinovyx_daily_settlement_items (
      tenant_id text NOT NULL,
      statement_id uuid NOT NULL,
      assessment_id uuid NOT NULL,
      amount_minor_units bigint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (tenant_id, statement_id, assessment_id),
      UNIQUE (tenant_id, assessment_id),
      FOREIGN KEY (tenant_id, statement_id) REFERENCES rinovyx_daily_settlement_statements(tenant_id, statement_id) ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id, assessment_id) REFERENCES rinovyx_commission_assessments(tenant_id, assessment_id) ON DELETE RESTRICT,
      CHECK (amount_minor_units >= 0)
    );

    CREATE TABLE rinovyx_settlement_payment_submissions (
      payment_submission_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      statement_id uuid NOT NULL,
      amount_minor_units bigint NOT NULL,
      currency_code varchar(3) NOT NULL,
      payment_reference varchar(160),
      evidence_note varchar(1000),
      state text NOT NULL DEFAULT 'submitted',
      submitted_at timestamptz NOT NULL DEFAULT now(),
      verified_by_user_id uuid,
      verified_at timestamptz,
      rejection_reason varchar(500),
      FOREIGN KEY (tenant_id, statement_id) REFERENCES rinovyx_daily_settlement_statements(tenant_id, statement_id) ON DELETE RESTRICT,
      CHECK (amount_minor_units > 0),
      CHECK (currency_code ~ '^[A-Z]{3}$'),
      CHECK (state IN ('submitted','verified','rejected')),
      CHECK ((state = 'verified' AND verified_at IS NOT NULL AND verified_by_user_id IS NOT NULL) OR state <> 'verified')
    );

    CREATE TABLE rinovyx_merchant_service_suspensions (
      suspension_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      statement_id uuid NOT NULL,
      suspended_at timestamptz NOT NULL,
      minimum_until timestamptz NOT NULL,
      lifted_at timestamptz,
      lift_reason text,
      created_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY (tenant_id, statement_id) REFERENCES rinovyx_daily_settlement_statements(tenant_id, statement_id) ON DELETE RESTRICT,
      CHECK (minimum_until >= suspended_at),
      CHECK ((lifted_at IS NULL AND lift_reason IS NULL) OR (lifted_at IS NOT NULL AND lift_reason IS NOT NULL))
    );

    CREATE TABLE rinovyx_settlement_reminder_log (
      reminder_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      settlement_date date NOT NULL,
      reminder_kind text NOT NULL,
      delivered_at timestamptz,
      state text NOT NULL DEFAULT 'queued',
      idempotency_key varchar(200) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, idempotency_key),
      CHECK (reminder_kind IN ('first','second','final','overdue')),
      CHECK (state IN ('queued','delivered','failed','cancelled'))
    );

    CREATE TABLE rinovyx_financial_ledger (
      ledger_entry_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      entry_type text NOT NULL,
      reference_id uuid NOT NULL,
      currency_code varchar(3) NOT NULL,
      amount_minor_units bigint NOT NULL,
      idempotency_key varchar(200) NOT NULL,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, idempotency_key),
      CHECK (entry_type IN ('commission_assessed','commission_adjusted','settlement_verified','suspension_started','suspension_lifted')),
      CHECK (currency_code ~ '^[A-Z]{3}$'),
      CHECK (amount_minor_units <> 0),
      CHECK (jsonb_typeof(metadata) = 'object')
    );

    CREATE FUNCTION reject_rinovyx_ledger_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX financial ledger is append-only';
    END;
    $function$;
    CREATE TRIGGER rinovyx_financial_ledger_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_financial_ledger
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_ledger_mutation();

    DO $rls$
    DECLARE table_name text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY[
        'rinovyx_commission_assessments',
        'rinovyx_daily_settlement_statements',
        'rinovyx_daily_settlement_items',
        'rinovyx_settlement_payment_submissions',
        'rinovyx_merchant_service_suspensions',
        'rinovyx_settlement_reminder_log',
        'rinovyx_financial_ledger'
      ] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
        EXECUTE format(
          'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
          table_name || '_tenant_scope', table_name
        );
      END LOOP;
    END;
    $rls$;

    CREATE INDEX rinovyx_assessments_tenant_date_idx
      ON rinovyx_commission_assessments(tenant_id, settlement_date, currency_code, assessed_at);
    CREATE INDEX rinovyx_statements_tenant_state_idx
      ON rinovyx_daily_settlement_statements(tenant_id, state, settlement_date DESC);
    CREATE INDEX rinovyx_payments_statement_state_idx
      ON rinovyx_settlement_payment_submissions(tenant_id, statement_id, state, submitted_at);
    CREATE INDEX rinovyx_suspensions_active_idx
      ON rinovyx_merchant_service_suspensions(tenant_id, minimum_until)
      WHERE lifted_at IS NULL;
    CREATE INDEX rinovyx_ledger_reference_idx
      ON rinovyx_financial_ledger(tenant_id, reference_id, created_at);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS rinovyx_ledger_reference_idx;
    DROP INDEX IF EXISTS rinovyx_suspensions_active_idx;
    DROP INDEX IF EXISTS rinovyx_payments_statement_state_idx;
    DROP INDEX IF EXISTS rinovyx_statements_tenant_state_idx;
    DROP INDEX IF EXISTS rinovyx_assessments_tenant_date_idx;
    DROP TRIGGER IF EXISTS rinovyx_financial_ledger_immutable ON rinovyx_financial_ledger;
    DROP FUNCTION IF EXISTS reject_rinovyx_ledger_mutation();
    DROP TABLE IF EXISTS rinovyx_financial_ledger;
    DROP TABLE IF EXISTS rinovyx_settlement_reminder_log;
    DROP TABLE IF EXISTS rinovyx_merchant_service_suspensions;
    DROP TABLE IF EXISTS rinovyx_settlement_payment_submissions;
    DROP TABLE IF EXISTS rinovyx_daily_settlement_items;
    DROP TABLE IF EXISTS rinovyx_daily_settlement_statements;
    DROP TABLE IF EXISTS rinovyx_commission_assessments;
  `);
};
