exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE rinovyx_order_finance_snapshots (
      finance_snapshot_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      gross_total_minor_units bigint NOT NULL,
      deposit_minor_units bigint NOT NULL,
      seller_direct_balance_minor_units bigint NOT NULL,
      commission_basis_minor_units bigint NOT NULL,
      commission_rate_bps integer NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      seller_authorization_id varchar(120) NOT NULL,
      seller_authorization_version varchar(80) NOT NULL,
      commission_policy_version varchar(80) NOT NULL,
      deposit_terms_version varchar(80) NOT NULL,
      attribution_reference varchar(200) NOT NULL,
      calculation_version varchar(40) NOT NULL,
      snapshotted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT rinovyx_order_finance_order_fk
        FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_finance_order_unique UNIQUE (tenant_id, order_id),
      CONSTRAINT rinovyx_order_finance_snapshot_tenant_id_unique UNIQUE (tenant_id, finance_snapshot_id),
      CONSTRAINT rinovyx_order_finance_currency CHECK (
        currency_code ~ '^[A-Z]{3}$' AND currency_minor_unit_exponent BETWEEN 0 AND 3
      ),
      CONSTRAINT rinovyx_order_finance_amounts CHECK (
        gross_total_minor_units > 0 AND deposit_minor_units > 0
        AND seller_direct_balance_minor_units > 0
        AND commission_basis_minor_units > 0
        AND commission_basis_minor_units <= gross_total_minor_units
        AND gross_total_minor_units::numeric =
          deposit_minor_units::numeric + seller_direct_balance_minor_units::numeric
        AND deposit_minor_units::numeric =
          floor((commission_basis_minor_units::numeric * commission_rate_bps::numeric + 5000) / 10000)
      ),
      CONSTRAINT rinovyx_order_finance_rate CHECK (commission_rate_bps BETWEEN 1 AND 10000),
      CONSTRAINT rinovyx_order_finance_versions CHECK (
        seller_authorization_id <> '' AND seller_authorization_version <> ''
        AND commission_policy_version <> '' AND deposit_terms_version <> ''
        AND attribution_reference <> '' AND calculation_version <> ''
      )
    );

    CREATE FUNCTION reject_rinovyx_order_finance_snapshot_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX order finance snapshots are immutable';
    END;
    $function$;
    CREATE TRIGGER rinovyx_order_finance_snapshot_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_order_finance_snapshots
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_order_finance_snapshot_mutation();

    CREATE TABLE rinovyx_order_deposit_submissions (
      deposit_submission_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      amount_minor_units bigint NOT NULL,
      currency_code varchar(3) NOT NULL,
      payment_reference varchar(160),
      evidence_note varchar(500),
      submitted_by_user_id uuid NOT NULL,
      submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      idempotency_key varchar(200) NOT NULL,
      CONSTRAINT rinovyx_deposit_submission_order_fk
        FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_deposit_submission_amount CHECK (amount_minor_units > 0),
      CONSTRAINT rinovyx_deposit_submission_currency CHECK (currency_code ~ '^[A-Z]{3}$'),
      CONSTRAINT rinovyx_deposit_submission_idempotency UNIQUE (tenant_id, idempotency_key)
    );

    CREATE TABLE rinovyx_order_finance_events (
      finance_event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      event_type text NOT NULL,
      amount_minor_units bigint,
      currency_code varchar(3),
      actor_user_id uuid,
      evidence_reference varchar(200),
      idempotency_key varchar(200) NOT NULL,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_order_finance_event_order_fk
        FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_finance_event_idempotency UNIQUE (tenant_id, idempotency_key),
      CONSTRAINT rinovyx_order_finance_event_type CHECK (event_type IN (
        'deposit_obligation_created',
        'deposit_submission_recorded',
        'deposit_manually_verified',
        'deposit_manually_rejected',
        'seller_commission_setoff_recorded',
        'seller_direct_balance_reported_received',
        'financial_adjustment_recorded'
      )),
      CONSTRAINT rinovyx_order_finance_event_amount CHECK (
        amount_minor_units IS NULL OR amount_minor_units <> 0
      ),
      CONSTRAINT rinovyx_order_finance_event_currency CHECK (
        currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'
      ),
      CONSTRAINT rinovyx_order_finance_event_metadata CHECK (jsonb_typeof(metadata) = 'object')
    );

    CREATE FUNCTION reject_rinovyx_order_finance_event_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX order finance events are append-only';
    END;
    $function$;
    CREATE TRIGGER rinovyx_order_finance_events_append_only
      BEFORE UPDATE OR DELETE ON rinovyx_order_finance_events
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_order_finance_event_mutation();

    DO $rls$
    DECLARE table_name text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY[
        'rinovyx_order_finance_snapshots',
        'rinovyx_order_deposit_submissions',
        'rinovyx_order_finance_events'
      ] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
        EXECUTE format(
          'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
          table_name || '_tenant_scope', table_name
        );
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', table_name);
      END LOOP;
    END;
    $rls$;

    REVOKE ALL ON FUNCTION reject_rinovyx_order_finance_snapshot_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION reject_rinovyx_order_finance_event_mutation() FROM PUBLIC;

    CREATE INDEX rinovyx_order_finance_events_order_idx
      ON rinovyx_order_finance_events(tenant_id, order_id, occurred_at, finance_event_id);
    CREATE INDEX rinovyx_deposit_submissions_order_idx
      ON rinovyx_order_deposit_submissions(tenant_id, order_id, submitted_at);
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 041 is forward-only: rolling back would remove immutable order finance snapshots, deposit evidence and financial audit events. Use a separately reviewed forward corrective migration.'
  );
};
