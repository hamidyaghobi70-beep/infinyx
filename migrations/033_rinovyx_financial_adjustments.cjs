exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE rinovyx_commission_disputes
      DROP CONSTRAINT rinovyx_dispute_state,
      ADD CONSTRAINT rinovyx_dispute_state CHECK (state IN ('submitted','approved','rejected','adjusted'));
    ALTER TABLE rinovyx_commission_disputes
      DROP CONSTRAINT rinovyx_dispute_review_shape,
      ADD CONSTRAINT rinovyx_dispute_review_shape CHECK (
        (state = 'submitted' AND reviewed_by_user_id IS NULL AND reviewed_at IS NULL AND review_reason IS NULL) OR
        (state IN ('approved','rejected','adjusted') AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL)
      );

    CREATE TABLE rinovyx_commission_adjustments (
      adjustment_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      dispute_id uuid NOT NULL,
      assessment_id uuid NOT NULL,
      amount_minor_units bigint NOT NULL,
      currency_code varchar(3) NOT NULL,
      reason varchar(1000) NOT NULL,
      idempotency_key varchar(200) NOT NULL,
      state text NOT NULL DEFAULT 'proposed',
      proposed_by_user_id uuid NOT NULL,
      proposed_at timestamptz NOT NULL DEFAULT now(),
      approved_by_user_id uuid,
      approved_at timestamptz,
      approval_reason varchar(1000),
      posted_by_user_id uuid,
      posted_at timestamptz,
      CONSTRAINT rinovyx_adjustment_dispute_fk
        FOREIGN KEY (tenant_id, dispute_id)
        REFERENCES rinovyx_commission_disputes(tenant_id, dispute_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_adjustment_assessment_fk
        FOREIGN KEY (tenant_id, assessment_id)
        REFERENCES rinovyx_commission_assessments(tenant_id, assessment_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_adjustment_amount CHECK (amount_minor_units > 0),
      CONSTRAINT rinovyx_adjustment_currency CHECK (currency_code ~ '^[A-Z]{3}$'),
      CONSTRAINT rinovyx_adjustment_reason CHECK (char_length(btrim(reason)) BETWEEN 5 AND 1000),
      CONSTRAINT rinovyx_adjustment_state CHECK (state IN ('proposed','approved','posted')),
      CONSTRAINT rinovyx_adjustment_approval_shape CHECK (
        (state = 'proposed' AND approved_by_user_id IS NULL AND approved_at IS NULL AND approval_reason IS NULL AND posted_by_user_id IS NULL AND posted_at IS NULL)
        OR (state = 'approved' AND approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL AND approval_reason IS NOT NULL AND posted_by_user_id IS NULL AND posted_at IS NULL)
        OR (state = 'posted' AND approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL AND approval_reason IS NOT NULL AND posted_by_user_id IS NOT NULL AND posted_at IS NOT NULL)
      ),
      CONSTRAINT rinovyx_adjustment_idempotency UNIQUE (tenant_id, idempotency_key),
      CONSTRAINT rinovyx_adjustment_dispute_unique UNIQUE (tenant_id, dispute_id),
      CONSTRAINT rinovyx_adjustment_tenant_id_unique UNIQUE (tenant_id, adjustment_id)
    );

    CREATE TABLE rinovyx_daily_settlement_adjustment_allocations (
      tenant_id text NOT NULL,
      statement_id uuid NOT NULL,
      adjustment_id uuid NOT NULL,
      amount_minor_units bigint NOT NULL,
      allocated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (tenant_id, statement_id, adjustment_id),
      FOREIGN KEY (tenant_id, statement_id)
        REFERENCES rinovyx_daily_settlement_statements(tenant_id, statement_id) ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id, adjustment_id)
        REFERENCES rinovyx_commission_adjustments(tenant_id, adjustment_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_adjustment_allocation_amount CHECK (amount_minor_units > 0)
    );

    ALTER TABLE rinovyx_commission_adjustments ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_commission_adjustments FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_commission_adjustments_tenant_scope
      ON rinovyx_commission_adjustments
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE rinovyx_daily_settlement_adjustment_allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_daily_settlement_adjustment_allocations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_adjustment_allocations_tenant_scope
      ON rinovyx_daily_settlement_adjustment_allocations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    CREATE FUNCTION guard_rinovyx_commission_adjustment_transition()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'RINOVYX commission adjustments are immutable';
      END IF;
      IF OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
        OR OLD.dispute_id IS DISTINCT FROM NEW.dispute_id
        OR OLD.assessment_id IS DISTINCT FROM NEW.assessment_id
        OR OLD.amount_minor_units IS DISTINCT FROM NEW.amount_minor_units
        OR OLD.currency_code IS DISTINCT FROM NEW.currency_code
        OR OLD.reason IS DISTINCT FROM NEW.reason
        OR OLD.idempotency_key IS DISTINCT FROM NEW.idempotency_key
        OR OLD.proposed_by_user_id IS DISTINCT FROM NEW.proposed_by_user_id
        OR OLD.proposed_at IS DISTINCT FROM NEW.proposed_at THEN
        RAISE EXCEPTION 'RINOVYX commission adjustment terms are immutable';
      END IF;
      IF OLD.state = 'proposed' AND NEW.state = 'approved' THEN
        IF NEW.approved_by_user_id = OLD.proposed_by_user_id
          OR NEW.posted_by_user_id IS NOT NULL OR NEW.posted_at IS NOT NULL THEN
          RAISE EXCEPTION 'Invalid RINOVYX commission adjustment approval';
        END IF;
        RETURN NEW;
      END IF;
      IF OLD.state = 'approved' AND NEW.state = 'posted' THEN
        IF OLD.approved_by_user_id IS DISTINCT FROM NEW.approved_by_user_id
          OR OLD.approved_at IS DISTINCT FROM NEW.approved_at
          OR OLD.approval_reason IS DISTINCT FROM NEW.approval_reason
          OR NEW.posted_by_user_id IS NULL OR NEW.posted_at IS NULL
          OR NEW.posted_by_user_id = OLD.proposed_by_user_id THEN
          RAISE EXCEPTION 'Invalid RINOVYX commission adjustment posting';
        END IF;
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'Invalid RINOVYX commission adjustment state transition';
    END;
    $function$;
    CREATE TRIGGER rinovyx_commission_adjustment_transition_guard
      BEFORE UPDATE OR DELETE ON rinovyx_commission_adjustments
      FOR EACH ROW EXECUTE FUNCTION guard_rinovyx_commission_adjustment_transition();

    CREATE FUNCTION reject_rinovyx_adjustment_allocation_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX settlement adjustment allocations are immutable';
    END;
    $function$;
    CREATE TRIGGER rinovyx_adjustment_allocation_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_daily_settlement_adjustment_allocations
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_adjustment_allocation_mutation();

    CREATE INDEX rinovyx_adjustments_tenant_state_idx
      ON rinovyx_commission_adjustments(tenant_id, state, proposed_at);
    CREATE INDEX rinovyx_adjustment_allocations_adjustment_idx
      ON rinovyx_daily_settlement_adjustment_allocations(tenant_id, adjustment_id);
  `);
};

exports.down = pgm => {
  pgm.sql(`
    DO $guard$
    BEGIN
      IF EXISTS (SELECT 1 FROM rinovyx_commission_adjustments)
        OR EXISTS (SELECT 1 FROM rinovyx_daily_settlement_adjustment_allocations) THEN
        RAISE EXCEPTION 'Cannot roll back RINOVYX financial adjustments after adjustment records exist; use a forward corrective migration to preserve financial audit history';
      END IF;
    END
    $guard$;

    DROP TRIGGER IF EXISTS rinovyx_adjustment_allocation_immutable ON rinovyx_daily_settlement_adjustment_allocations;
    DROP FUNCTION IF EXISTS reject_rinovyx_adjustment_allocation_mutation();
    DROP TRIGGER IF EXISTS rinovyx_commission_adjustment_transition_guard ON rinovyx_commission_adjustments;
    DROP FUNCTION IF EXISTS guard_rinovyx_commission_adjustment_transition();
    DROP INDEX IF EXISTS rinovyx_adjustment_allocations_adjustment_idx;
    DROP INDEX IF EXISTS rinovyx_adjustments_tenant_state_idx;
    DROP TABLE IF EXISTS rinovyx_daily_settlement_adjustment_allocations;
    DROP TABLE IF EXISTS rinovyx_commission_adjustments;

    ALTER TABLE rinovyx_commission_disputes
      DROP CONSTRAINT rinovyx_dispute_state,
      ADD CONSTRAINT rinovyx_dispute_state CHECK (state IN ('submitted','approved','rejected'));
    ALTER TABLE rinovyx_commission_disputes
      DROP CONSTRAINT rinovyx_dispute_review_shape,
      ADD CONSTRAINT rinovyx_dispute_review_shape CHECK (
        (state = 'submitted' AND reviewed_by_user_id IS NULL AND reviewed_at IS NULL AND review_reason IS NULL) OR
        (state IN ('approved','rejected') AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL)
      );
  `);
};
