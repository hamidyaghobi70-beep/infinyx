exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE rinovyx_store_commission_rate_rules (
      rate_rule_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      version integer NOT NULL,
      rate_bps integer NOT NULL,
      effective_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now(),
      created_by_user_id uuid,
      reason varchar(500) NOT NULL,
      CONSTRAINT rinovyx_store_commission_rate_version_unique UNIQUE (tenant_id, version),
      CONSTRAINT rinovyx_store_commission_rate_range CHECK (rate_bps BETWEEN 0 AND 10000),
      CONSTRAINT rinovyx_store_commission_rate_version CHECK (version > 0),
      CONSTRAINT rinovyx_store_commission_rate_reason CHECK (char_length(btrim(reason)) BETWEEN 5 AND 500)
    );

    ALTER TABLE rinovyx_store_commission_rate_rules ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_store_commission_rate_rules FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_store_commission_rate_tenant_scope
      ON rinovyx_store_commission_rate_rules
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    CREATE FUNCTION reject_rinovyx_commission_rate_rule_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX commission rate rules are immutable';
    END;
    $function$;

    CREATE TRIGGER rinovyx_store_commission_rate_rules_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_store_commission_rate_rules
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_commission_rate_rule_mutation();

    CREATE INDEX rinovyx_store_commission_rate_effective_idx
      ON rinovyx_store_commission_rate_rules(tenant_id, effective_at DESC, version DESC);
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 034 is forward-only: rolling back would delete the store commission rate history. Use a separately reviewed forward corrective migration.'
  );
};
