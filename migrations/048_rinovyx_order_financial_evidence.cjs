exports.shorthands = undefined;

/**
 * OFG-02 additive persistence.
 *
 * Forward-only. Existing snapshot rows and migrations 026/041/047 are not
 * rewritten. The legacy validator branch is retained verbatim in behavior.
 * OFG-02 evidence rows are inserted before the immutable header; their
 * header FKs are deferred and the header validator reconciles the complete
 * evidence set before accepting the header.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.order_items
      ADD CONSTRAINT order_items_tenant_order_item_unique
      UNIQUE (tenant_id, order_id, order_item_id);

    ALTER TABLE public.rinovyx_order_financial_snapshots
      ADD CONSTRAINT rinovyx_order_financial_snapshot_tenant_order_identity
        UNIQUE (tenant_id, order_id, snapshot_id),
      ADD COLUMN completeness varchar(16),
      ADD COLUMN discount_allocation_algorithm varchar(64),
      ADD COLUMN discount_stacking_policy_version varchar(64);

    CREATE TABLE public.rinovyx_order_financial_item_allocations (
      allocation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      order_item_id uuid NOT NULL,
      gross_minor_units bigint NOT NULL CHECK (gross_minor_units >= 0),
      discount_minor_units bigint NOT NULL CHECK (discount_minor_units >= 0),
      net_merchandise_minor_units bigint NOT NULL CHECK (net_merchandise_minor_units >= 0),
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      calculation_version varchar(64) NOT NULL,
      CONSTRAINT rinovyx_ofg02_item_allocation_arithmetic
        CHECK (gross_minor_units::numeric - discount_minor_units::numeric = net_merchandise_minor_units::numeric),
      CONSTRAINT rinovyx_ofg02_item_allocation_identity
        UNIQUE (tenant_id, snapshot_id, order_item_id),
      CONSTRAINT rinovyx_ofg02_item_allocation_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED,
      CONSTRAINT rinovyx_ofg02_item_allocation_order_item_fk
        FOREIGN KEY (tenant_id, order_id, order_item_id)
        REFERENCES public.order_items(tenant_id, order_id, order_item_id)
        ON DELETE RESTRICT
    );

    CREATE TABLE public.rinovyx_order_financial_discount_evaluations (
      evaluation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      evaluation_status varchar(32) NOT NULL
        CHECK (evaluation_status IN ('evaluated_none', 'evaluated_with_discounts')),
      discount_id varchar(128),
      amount_minor_units bigint NOT NULL CHECK (amount_minor_units >= 0),
      stacking_order integer,
      policy_version varchar(64) NOT NULL CHECK (policy_version ~ '^[a-z0-9][a-z0-9._-]{0,63}
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      CONSTRAINT rinovyx_ofg02_discount_evaluation_shape CHECK (
        (evaluation_status = 'evaluated_none' AND discount_id IS NULL
          AND amount_minor_units = 0 AND stacking_order IS NULL)
        OR
        (evaluation_status = 'evaluated_with_discounts' AND discount_id IS NOT NULL
          AND discount_id <> '' AND stacking_order IS NOT NULL AND stacking_order >= 0)
      ),
      CONSTRAINT rinovyx_ofg02_discount_evaluation_identity
        UNIQUE (tenant_id, snapshot_id, discount_id),
      CONSTRAINT rinovyx_ofg02_discount_evaluation_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE UNIQUE INDEX rinovyx_ofg02_discount_none_once
      ON public.rinovyx_order_financial_discount_evaluations(tenant_id, snapshot_id)
      WHERE evaluation_status = 'evaluated_none';

    CREATE TABLE public.rinovyx_order_financial_discount_allocations (
      discount_allocation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      discount_id varchar(128) NOT NULL,
      order_item_id uuid NOT NULL,
      eligible boolean NOT NULL,
      allocated_minor_units bigint NOT NULL CHECK (allocated_minor_units >= 0),
      remainder_numerator numeric(38,0) NOT NULL CHECK (remainder_numerator >= 0),
      remainder_rank integer NOT NULL CHECK (remainder_rank >= 0),
      allocation_algorithm varchar(64) NOT NULL,
      CONSTRAINT rinovyx_ofg02_discount_allocation_ineligible_zero
        CHECK (eligible OR allocated_minor_units = 0),
      CONSTRAINT rinovyx_ofg02_discount_allocation_identity
        UNIQUE (tenant_id, snapshot_id, discount_id, order_item_id),
      CONSTRAINT rinovyx_ofg02_discount_allocation_eval_fk
        FOREIGN KEY (tenant_id, snapshot_id, discount_id)
        REFERENCES public.rinovyx_order_financial_discount_evaluations(tenant_id, snapshot_id, discount_id)
        DEFERRABLE INITIALLY DEFERRED,
      CONSTRAINT rinovyx_ofg02_discount_allocation_item_fk
        FOREIGN KEY (tenant_id, snapshot_id, order_item_id)
        REFERENCES public.rinovyx_order_financial_item_allocations(tenant_id, snapshot_id, order_item_id)
        DEFERRABLE INITIALLY DEFERRED,
      CONSTRAINT rinovyx_ofg02_discount_allocation_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE TABLE public.rinovyx_order_financial_charge_components (
      component_row_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      component_id varchar(128) NOT NULL CHECK (length(btrim(component_id)) > 0),
      component_kind varchar(16) NOT NULL CHECK (component_kind IN ('tax', 'shipping', 'other')),
      component_state varchar(16) NOT NULL
        CHECK (component_state IN ('KNOWN_ZERO', 'KNOWN_NONZERO', 'NOT_APPLICABLE')),
      amount_minor_units bigint,
      payable boolean NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      evidence_ref varchar(256) NOT NULL CHECK (length(btrim(evidence_ref)) > 0),
      policy_version varchar(64) NOT NULL CHECK (policy_version ~ '^[a-z0-9][a-z0-9._-]{0,63}
      CONSTRAINT rinovyx_ofg02_charge_state_amount CHECK (
        (component_state = 'NOT_APPLICABLE' AND amount_minor_units IS NULL AND payable = false)
        OR (component_state = 'KNOWN_ZERO' AND amount_minor_units = 0)
        OR (component_state = 'KNOWN_NONZERO' AND amount_minor_units > 0)
      ),
      CONSTRAINT rinovyx_ofg02_charge_identity UNIQUE (tenant_id, snapshot_id, component_id),
      CONSTRAINT rinovyx_ofg02_charge_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE TABLE public.rinovyx_order_financial_calculation_audit (
      audit_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      calculation_version varchar(64) NOT NULL,
      discount_stacking_policy_version varchar(64) NOT NULL,
      discount_allocation_algorithm varchar(64) NOT NULL,
      input_digest varchar(256) NOT NULL CHECK (length(btrim(input_digest)) > 0),
      output_digest varchar(256) NOT NULL CHECK (length(btrim(output_digest)) > 0),
      actor_user_id text,
      correlation_id varchar(128) NOT NULL CHECK (length(btrim(correlation_id)) > 0),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_ofg02_calculation_audit_one
        UNIQUE (tenant_id, snapshot_id),
      CONSTRAINT rinovyx_ofg02_calculation_audit_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX OFG-02 financial evidence is immutable'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_ofg02_item_allocations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_item_allocations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_discount_evaluations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_discount_evaluations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_discount_allocations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_discount_allocations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_charge_components_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_charge_components
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_calculation_audit_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_calculation_audit
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_order_financial_snapshot()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      order_row record;
      item_count bigint;
      allocation_count bigint;
      gross_total numeric;
      discount_total numeric;
      net_total numeric;
      discount_eval_count bigint;
      discount_none_count bigint;
      discount_with_count bigint;
      discount_eval_total numeric;
      discount_alloc_count bigint;
      discount_alloc_total numeric;
      item_discount_alloc_total numeric;
      charge_count bigint;
      tax_total numeric;
      shipping_total numeric;
      other_total numeric;
      audit_count bigint;
      bad_count bigint;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Financial snapshot tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;

      SELECT status, subtotal_minor_units, total_minor_units,
             currency_code, currency_minor_unit_exponent
        INTO order_row
        FROM public.orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Financial snapshot order does not exist'
          USING ERRCODE = '23503';
      END IF;
      IF order_row.status <> 'draft' THEN
        RAISE EXCEPTION 'Financial snapshot must be created before order confirmation'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.calculation_version = 'legacy-subtotal-only-v1' THEN
        IF NEW.currency_code <> order_row.currency_code
           OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent
           OR NEW.merchandise_subtotal_minor_units <> order_row.subtotal_minor_units
           OR NEW.payable_total_minor_units <> order_row.total_minor_units THEN
          RAISE EXCEPTION 'Financial snapshot does not match the draft order currency and legacy totals'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.discount_minor_units <> 0 OR NEW.tax_minor_units <> 0
           OR NEW.shipping_minor_units <> 0 OR NEW.other_charge_minor_units <> 0
           OR NEW.payable_total_minor_units <> NEW.merchandise_subtotal_minor_units THEN
          RAISE EXCEPTION 'Legacy subtotal-only snapshot components must remain zero'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.completeness IS NOT NULL
           OR NEW.discount_allocation_algorithm IS NOT NULL
           OR NEW.discount_stacking_policy_version IS NOT NULL THEN
          RAISE EXCEPTION 'Legacy snapshot metadata must remain unset'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END IF;

      IF NEW.calculation_version <> 'ofg-02-deterministic-v1'
         OR NEW.completeness <> 'COMPLETE'
         OR NEW.discount_allocation_algorithm <> 'largest-remainder-item-id-v1'
         OR NEW.discount_stacking_policy_version IS NULL
         OR NEW.discount_stacking_policy_version !~ '^[a-z0-9][a-z0-9._-]{0,63}$' THEN
        RAISE EXCEPTION 'Unsupported or incomplete OFG-02 snapshot metadata'
          USING ERRCODE = '23514';
      END IF;
      IF NEW.currency_code <> order_row.currency_code
         OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'OFG-02 snapshot currency does not match the draft order'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO item_count
        FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      SELECT count(*),
             COALESCE(sum(gross_minor_units::numeric), 0),
             COALESCE(sum(discount_minor_units::numeric), 0),
             COALESCE(sum(net_merchandise_minor_units::numeric), 0)
        INTO allocation_count, gross_total, discount_total, net_total
        FROM public.rinovyx_order_financial_item_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF item_count = 0 OR allocation_count <> item_count THEN
        RAISE EXCEPTION 'OFG-02 requires exactly one item allocation for every frozen order item'
          USING ERRCODE = '23514';
      END IF;
      SELECT count(*) INTO bad_count
        FROM public.rinovyx_order_financial_item_allocations a
        JOIN public.order_items i
          ON i.tenant_id = a.tenant_id AND i.order_id = a.order_id
         AND i.order_item_id = a.order_item_id
       WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
         AND a.snapshot_id = NEW.snapshot_id
         AND (a.gross_minor_units::numeric <> i.unit_price_minor_units::numeric * i.quantity::numeric
           OR a.currency_code <> i.currency_code
           OR a.currency_minor_unit_exponent <> i.currency_minor_unit_exponent
           OR a.calculation_version <> NEW.calculation_version);
      IF bad_count <> 0 OR gross_total <> NEW.merchandise_subtotal_minor_units::numeric
         OR discount_total <> NEW.discount_minor_units::numeric
         OR net_total <> (NEW.merchandise_subtotal_minor_units::numeric - NEW.discount_minor_units::numeric) THEN
        RAISE EXCEPTION 'OFG-02 item allocations do not reconcile to frozen items and snapshot header'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*),
             count(*) FILTER (WHERE evaluation_status = 'evaluated_none'),
             count(*) FILTER (WHERE evaluation_status = 'evaluated_with_discounts'),
             COALESCE(sum(amount_minor_units::numeric), 0)
        INTO discount_eval_count, discount_none_count, discount_with_count, discount_eval_total
        FROM public.rinovyx_order_financial_discount_evaluations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND currency_code = NEW.currency_code
         AND currency_minor_unit_exponent = NEW.currency_minor_unit_exponent;
      IF discount_eval_count = 0
         OR (discount_none_count = 1 AND discount_with_count <> 0)
         OR (discount_with_count > 0 AND discount_none_count <> 0)
         OR (discount_none_count = 0 AND discount_with_count = 0)
         OR discount_eval_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'OFG-02 requires explicit, internally consistent discount evaluation evidence'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*), COALESCE(sum(allocated_minor_units::numeric), 0)
        INTO discount_alloc_count, discount_alloc_total
        FROM public.rinovyx_order_financial_discount_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF discount_with_count = 0 AND discount_alloc_count <> 0 THEN
        RAISE EXCEPTION 'No-discount evaluation cannot contain discount allocations'
          USING ERRCODE = '23514';
      END IF;
      IF discount_with_count > 0 THEN
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_evaluations d
         WHERE d.tenant_id = NEW.tenant_id AND d.order_id = NEW.order_id
           AND d.snapshot_id = NEW.snapshot_id
           AND d.evaluation_status = 'evaluated_with_discounts'
           AND (SELECT count(*) FROM public.rinovyx_order_financial_discount_allocations a
                 WHERE a.tenant_id = d.tenant_id AND a.order_id = d.order_id
                   AND a.snapshot_id = d.snapshot_id AND a.discount_id = d.discount_id) <> item_count;
        IF bad_count <> 0 THEN
          RAISE EXCEPTION 'Each evaluated discount must have an explicit allocation outcome for every order item'
            USING ERRCODE = '23514';
        END IF;
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_allocations a
          JOIN public.rinovyx_order_financial_discount_evaluations d
            ON d.tenant_id = a.tenant_id AND d.snapshot_id = a.snapshot_id
           AND d.discount_id = a.discount_id
         WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
           AND a.snapshot_id = NEW.snapshot_id
           AND (a.allocation_algorithm <> NEW.discount_allocation_algorithm
             OR a.remainder_rank < 0
             OR (NOT a.eligible AND a.allocated_minor_units <> 0));
        IF bad_count <> 0 THEN
          RAISE EXCEPTION 'Discount allocation evidence does not match its policy algorithm'
            USING ERRCODE = '23514';
        END IF;
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_evaluations d
         WHERE d.tenant_id = NEW.tenant_id AND d.order_id = NEW.order_id
           AND d.snapshot_id = NEW.snapshot_id
           AND d.evaluation_status = 'evaluated_with_discounts'
           AND (SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
                  FROM public.rinovyx_order_financial_discount_allocations a
                 WHERE a.tenant_id = d.tenant_id AND a.snapshot_id = d.snapshot_id
                   AND a.discount_id = d.discount_id) <> d.amount_minor_units::numeric;
        IF bad_count <> 0 OR discount_alloc_total <> NEW.discount_minor_units::numeric THEN
          RAISE EXCEPTION 'Per-discount allocations do not reconcile to evaluated discounts'
            USING ERRCODE = '23514';
        END IF;
      END IF;
      SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
        INTO item_discount_alloc_total
        FROM public.rinovyx_order_financial_discount_allocations a
       WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
         AND a.snapshot_id = NEW.snapshot_id;
      SELECT count(*) INTO bad_count
        FROM public.rinovyx_order_financial_item_allocations i
       WHERE i.tenant_id = NEW.tenant_id AND i.order_id = NEW.order_id
         AND i.snapshot_id = NEW.snapshot_id
         AND i.discount_minor_units::numeric <>
           (SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
              FROM public.rinovyx_order_financial_discount_allocations a
             WHERE a.tenant_id = i.tenant_id AND a.order_id = i.order_id
               AND a.snapshot_id = i.snapshot_id AND a.order_item_id = i.order_item_id);
      IF bad_count <> 0 OR item_discount_alloc_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'Per-item discount allocations do not reconcile to item financial allocations'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO charge_count
        FROM public.rinovyx_order_financial_charge_components
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND currency_code = NEW.currency_code
         AND currency_minor_unit_exponent = NEW.currency_minor_unit_exponent;
      IF charge_count = 0 THEN
        RAISE EXCEPTION 'OFG-02 requires explicit tax, shipping and other charge component evidence'
          USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                      WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                        AND snapshot_id = NEW.snapshot_id AND component_kind = 'tax')
         OR NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                           AND snapshot_id = NEW.snapshot_id AND component_kind = 'shipping')
         OR NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                           AND snapshot_id = NEW.snapshot_id AND component_kind = 'other') THEN
        RAISE EXCEPTION 'OFG-02 requires explicit component state for tax, shipping and other'
          USING ERRCODE = '23514';
      END IF;
      SELECT COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'tax' AND payable), 0),
             COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'shipping' AND payable), 0),
             COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'other' AND payable), 0)
        INTO tax_total, shipping_total, other_total
        FROM public.rinovyx_order_financial_charge_components
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF tax_total <> NEW.tax_minor_units::numeric
         OR shipping_total <> NEW.shipping_minor_units::numeric
         OR other_total <> NEW.other_charge_minor_units::numeric THEN
        RAISE EXCEPTION 'OFG-02 payable charge components do not reconcile to snapshot header'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO audit_count
        FROM public.rinovyx_order_financial_calculation_audit
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND calculation_version = NEW.calculation_version
         AND discount_stacking_policy_version = NEW.discount_stacking_policy_version
         AND discount_allocation_algorithm = NEW.discount_allocation_algorithm;
      IF audit_count <> 1 THEN
        RAISE EXCEPTION 'OFG-02 requires exactly one matching calculation audit record'
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $function$;

    ALTER TABLE public.rinovyx_order_financial_item_allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_item_allocations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_item_allocations_tenant_scope
      ON public.rinovyx_order_financial_item_allocations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_discount_evaluations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_discount_evaluations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_discount_evaluations_tenant_scope
      ON public.rinovyx_order_financial_discount_evaluations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_discount_allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_discount_allocations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_discount_allocations_tenant_scope
      ON public.rinovyx_order_financial_discount_allocations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_charge_components ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_charge_components FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_charge_components_tenant_scope
      ON public.rinovyx_order_financial_charge_components
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_calculation_audit ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_calculation_audit FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_calculation_audit_tenant_scope
      ON public.rinovyx_order_financial_calculation_audit
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON public.rinovyx_order_financial_item_allocations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_discount_evaluations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_discount_allocations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_charge_components FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_calculation_audit FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_item_allocations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_discount_evaluations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_discount_allocations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_charge_components TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_calculation_audit TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_item_allocations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_discount_evaluations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_discount_allocations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_charge_components FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_calculation_audit FROM infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_ofg02_evidence_mutation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 048 is forward-only: dropping OFG-02 immutable financial evidence would destroy audit history.'
  );
};
),
      evidence_ref varchar(256) NOT NULL CHECK (length(btrim(evidence_ref)) > 0),
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      CONSTRAINT rinovyx_ofg02_discount_evaluation_shape CHECK (
        (evaluation_status = 'evaluated_none' AND discount_id IS NULL
          AND amount_minor_units = 0 AND stacking_order IS NULL)
        OR
        (evaluation_status = 'evaluated_with_discounts' AND discount_id IS NOT NULL
          AND discount_id <> '' AND stacking_order IS NOT NULL AND stacking_order >= 0)
      ),
      CONSTRAINT rinovyx_ofg02_discount_evaluation_identity
        UNIQUE (tenant_id, snapshot_id, discount_id),
      CONSTRAINT rinovyx_ofg02_discount_evaluation_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE UNIQUE INDEX rinovyx_ofg02_discount_none_once
      ON public.rinovyx_order_financial_discount_evaluations(tenant_id, snapshot_id)
      WHERE evaluation_status = 'evaluated_none';

    CREATE TABLE public.rinovyx_order_financial_discount_allocations (
      discount_allocation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      discount_id varchar(128) NOT NULL,
      order_item_id uuid NOT NULL,
      eligible boolean NOT NULL,
      allocated_minor_units bigint NOT NULL CHECK (allocated_minor_units >= 0),
      remainder_numerator numeric(38,0) NOT NULL CHECK (remainder_numerator >= 0),
      remainder_rank integer NOT NULL CHECK (remainder_rank >= 0),
      allocation_algorithm varchar(64) NOT NULL,
      CONSTRAINT rinovyx_ofg02_discount_allocation_ineligible_zero
        CHECK (eligible OR allocated_minor_units = 0),
      CONSTRAINT rinovyx_ofg02_discount_allocation_identity
        UNIQUE (tenant_id, snapshot_id, discount_id, order_item_id),
      CONSTRAINT rinovyx_ofg02_discount_allocation_eval_fk
        FOREIGN KEY (tenant_id, snapshot_id, discount_id)
        REFERENCES public.rinovyx_order_financial_discount_evaluations(tenant_id, snapshot_id, discount_id)
        DEFERRABLE INITIALLY DEFERRED,
      CONSTRAINT rinovyx_ofg02_discount_allocation_item_fk
        FOREIGN KEY (tenant_id, snapshot_id, order_item_id)
        REFERENCES public.rinovyx_order_financial_item_allocations(tenant_id, snapshot_id, order_item_id)
        DEFERRABLE INITIALLY DEFERRED,
      CONSTRAINT rinovyx_ofg02_discount_allocation_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE TABLE public.rinovyx_order_financial_charge_components (
      component_row_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      component_id varchar(128) NOT NULL,
      component_kind varchar(16) NOT NULL CHECK (component_kind IN ('tax', 'shipping', 'other')),
      component_state varchar(16) NOT NULL
        CHECK (component_state IN ('KNOWN_ZERO', 'KNOWN_NONZERO', 'NOT_APPLICABLE')),
      amount_minor_units bigint,
      payable boolean NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      evidence_ref varchar(256) NOT NULL,
      policy_version varchar(64) NOT NULL,
      CONSTRAINT rinovyx_ofg02_charge_state_amount CHECK (
        (component_state = 'NOT_APPLICABLE' AND amount_minor_units IS NULL AND payable = false)
        OR (component_state = 'KNOWN_ZERO' AND amount_minor_units = 0)
        OR (component_state = 'KNOWN_NONZERO' AND amount_minor_units > 0)
      ),
      CONSTRAINT rinovyx_ofg02_charge_identity UNIQUE (tenant_id, snapshot_id, component_id),
      CONSTRAINT rinovyx_ofg02_charge_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE TABLE public.rinovyx_order_financial_calculation_audit (
      audit_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      calculation_version varchar(64) NOT NULL,
      discount_stacking_policy_version varchar(64) NOT NULL,
      discount_allocation_algorithm varchar(64) NOT NULL,
      input_digest varchar(256) NOT NULL CHECK (length(btrim(input_digest)) > 0),
      output_digest varchar(256) NOT NULL CHECK (length(btrim(output_digest)) > 0),
      actor_user_id text,
      correlation_id varchar(128) NOT NULL CHECK (length(btrim(correlation_id)) > 0),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_ofg02_calculation_audit_one
        UNIQUE (tenant_id, snapshot_id),
      CONSTRAINT rinovyx_ofg02_calculation_audit_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX OFG-02 financial evidence is immutable'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_ofg02_item_allocations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_item_allocations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_discount_evaluations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_discount_evaluations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_discount_allocations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_discount_allocations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_charge_components_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_charge_components
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_calculation_audit_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_calculation_audit
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_order_financial_snapshot()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      order_row record;
      item_count bigint;
      allocation_count bigint;
      gross_total numeric;
      discount_total numeric;
      net_total numeric;
      discount_eval_count bigint;
      discount_none_count bigint;
      discount_with_count bigint;
      discount_eval_total numeric;
      discount_alloc_count bigint;
      discount_alloc_total numeric;
      item_discount_alloc_total numeric;
      charge_count bigint;
      tax_total numeric;
      shipping_total numeric;
      other_total numeric;
      audit_count bigint;
      bad_count bigint;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Financial snapshot tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;

      SELECT status, subtotal_minor_units, total_minor_units,
             currency_code, currency_minor_unit_exponent
        INTO order_row
        FROM public.orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Financial snapshot order does not exist'
          USING ERRCODE = '23503';
      END IF;
      IF order_row.status <> 'draft' THEN
        RAISE EXCEPTION 'Financial snapshot must be created before order confirmation'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.calculation_version = 'legacy-subtotal-only-v1' THEN
        IF NEW.currency_code <> order_row.currency_code
           OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent
           OR NEW.merchandise_subtotal_minor_units <> order_row.subtotal_minor_units
           OR NEW.payable_total_minor_units <> order_row.total_minor_units THEN
          RAISE EXCEPTION 'Financial snapshot does not match the draft order currency and legacy totals'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.discount_minor_units <> 0 OR NEW.tax_minor_units <> 0
           OR NEW.shipping_minor_units <> 0 OR NEW.other_charge_minor_units <> 0
           OR NEW.payable_total_minor_units <> NEW.merchandise_subtotal_minor_units THEN
          RAISE EXCEPTION 'Legacy subtotal-only snapshot components must remain zero'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.completeness IS NOT NULL
           OR NEW.discount_allocation_algorithm IS NOT NULL
           OR NEW.discount_stacking_policy_version IS NOT NULL THEN
          RAISE EXCEPTION 'Legacy snapshot metadata must remain unset'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END IF;

      IF NEW.calculation_version <> 'ofg-02-deterministic-v1'
         OR NEW.completeness <> 'COMPLETE'
         OR NEW.discount_allocation_algorithm <> 'largest-remainder-item-id-v1'
         OR NEW.discount_stacking_policy_version IS NULL
         OR NEW.discount_stacking_policy_version !~ '^[a-z0-9][a-z0-9._-]{0,63}$' THEN
        RAISE EXCEPTION 'Unsupported or incomplete OFG-02 snapshot metadata'
          USING ERRCODE = '23514';
      END IF;
      IF NEW.currency_code <> order_row.currency_code
         OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'OFG-02 snapshot currency does not match the draft order'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO item_count
        FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      SELECT count(*),
             COALESCE(sum(gross_minor_units::numeric), 0),
             COALESCE(sum(discount_minor_units::numeric), 0),
             COALESCE(sum(net_merchandise_minor_units::numeric), 0)
        INTO allocation_count, gross_total, discount_total, net_total
        FROM public.rinovyx_order_financial_item_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF item_count = 0 OR allocation_count <> item_count THEN
        RAISE EXCEPTION 'OFG-02 requires exactly one item allocation for every frozen order item'
          USING ERRCODE = '23514';
      END IF;
      SELECT count(*) INTO bad_count
        FROM public.rinovyx_order_financial_item_allocations a
        JOIN public.order_items i
          ON i.tenant_id = a.tenant_id AND i.order_id = a.order_id
         AND i.order_item_id = a.order_item_id
       WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
         AND a.snapshot_id = NEW.snapshot_id
         AND (a.gross_minor_units::numeric <> i.unit_price_minor_units::numeric * i.quantity::numeric
           OR a.currency_code <> i.currency_code
           OR a.currency_minor_unit_exponent <> i.currency_minor_unit_exponent
           OR a.calculation_version <> NEW.calculation_version);
      IF bad_count <> 0 OR gross_total <> NEW.merchandise_subtotal_minor_units::numeric
         OR discount_total <> NEW.discount_minor_units::numeric
         OR net_total <> (NEW.merchandise_subtotal_minor_units::numeric - NEW.discount_minor_units::numeric) THEN
        RAISE EXCEPTION 'OFG-02 item allocations do not reconcile to frozen items and snapshot header'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*),
             count(*) FILTER (WHERE evaluation_status = 'evaluated_none'),
             count(*) FILTER (WHERE evaluation_status = 'evaluated_with_discounts'),
             COALESCE(sum(amount_minor_units::numeric), 0)
        INTO discount_eval_count, discount_none_count, discount_with_count, discount_eval_total
        FROM public.rinovyx_order_financial_discount_evaluations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND currency_code = NEW.currency_code
         AND currency_minor_unit_exponent = NEW.currency_minor_unit_exponent;
      IF discount_eval_count = 0
         OR (discount_none_count = 1 AND discount_with_count <> 0)
         OR (discount_with_count > 0 AND discount_none_count <> 0)
         OR (discount_none_count = 0 AND discount_with_count = 0)
         OR discount_eval_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'OFG-02 requires explicit, internally consistent discount evaluation evidence'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*), COALESCE(sum(allocated_minor_units::numeric), 0)
        INTO discount_alloc_count, discount_alloc_total
        FROM public.rinovyx_order_financial_discount_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF discount_with_count = 0 AND discount_alloc_count <> 0 THEN
        RAISE EXCEPTION 'No-discount evaluation cannot contain discount allocations'
          USING ERRCODE = '23514';
      END IF;
      IF discount_with_count > 0 THEN
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_evaluations d
         WHERE d.tenant_id = NEW.tenant_id AND d.order_id = NEW.order_id
           AND d.snapshot_id = NEW.snapshot_id
           AND d.evaluation_status = 'evaluated_with_discounts'
           AND (SELECT count(*) FROM public.rinovyx_order_financial_discount_allocations a
                 WHERE a.tenant_id = d.tenant_id AND a.order_id = d.order_id
                   AND a.snapshot_id = d.snapshot_id AND a.discount_id = d.discount_id) <> item_count;
        IF bad_count <> 0 THEN
          RAISE EXCEPTION 'Each evaluated discount must have an explicit allocation outcome for every order item'
            USING ERRCODE = '23514';
        END IF;
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_allocations a
          JOIN public.rinovyx_order_financial_discount_evaluations d
            ON d.tenant_id = a.tenant_id AND d.snapshot_id = a.snapshot_id
           AND d.discount_id = a.discount_id
         WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
           AND a.snapshot_id = NEW.snapshot_id
           AND (a.allocation_algorithm <> NEW.discount_allocation_algorithm
             OR a.remainder_rank < 0
             OR (NOT a.eligible AND a.allocated_minor_units <> 0));
        IF bad_count <> 0 THEN
          RAISE EXCEPTION 'Discount allocation evidence does not match its policy algorithm'
            USING ERRCODE = '23514';
        END IF;
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_evaluations d
         WHERE d.tenant_id = NEW.tenant_id AND d.order_id = NEW.order_id
           AND d.snapshot_id = NEW.snapshot_id
           AND d.evaluation_status = 'evaluated_with_discounts'
           AND (SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
                  FROM public.rinovyx_order_financial_discount_allocations a
                 WHERE a.tenant_id = d.tenant_id AND a.snapshot_id = d.snapshot_id
                   AND a.discount_id = d.discount_id) <> d.amount_minor_units::numeric;
        IF bad_count <> 0 OR discount_alloc_total <> NEW.discount_minor_units::numeric THEN
          RAISE EXCEPTION 'Per-discount allocations do not reconcile to evaluated discounts'
            USING ERRCODE = '23514';
        END IF;
      END IF;
      SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
        INTO item_discount_alloc_total
        FROM public.rinovyx_order_financial_discount_allocations a
       WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
         AND a.snapshot_id = NEW.snapshot_id;
      SELECT count(*) INTO bad_count
        FROM public.rinovyx_order_financial_item_allocations i
       WHERE i.tenant_id = NEW.tenant_id AND i.order_id = NEW.order_id
         AND i.snapshot_id = NEW.snapshot_id
         AND i.discount_minor_units::numeric <>
           (SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
              FROM public.rinovyx_order_financial_discount_allocations a
             WHERE a.tenant_id = i.tenant_id AND a.order_id = i.order_id
               AND a.snapshot_id = i.snapshot_id AND a.order_item_id = i.order_item_id);
      IF bad_count <> 0 OR item_discount_alloc_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'Per-item discount allocations do not reconcile to item financial allocations'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO charge_count
        FROM public.rinovyx_order_financial_charge_components
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND currency_code = NEW.currency_code
         AND currency_minor_unit_exponent = NEW.currency_minor_unit_exponent;
      IF charge_count = 0 THEN
        RAISE EXCEPTION 'OFG-02 requires explicit tax, shipping and other charge component evidence'
          USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                      WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                        AND snapshot_id = NEW.snapshot_id AND component_kind = 'tax')
         OR NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                           AND snapshot_id = NEW.snapshot_id AND component_kind = 'shipping')
         OR NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                           AND snapshot_id = NEW.snapshot_id AND component_kind = 'other') THEN
        RAISE EXCEPTION 'OFG-02 requires explicit component state for tax, shipping and other'
          USING ERRCODE = '23514';
      END IF;
      SELECT COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'tax' AND payable), 0),
             COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'shipping' AND payable), 0),
             COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'other' AND payable), 0)
        INTO tax_total, shipping_total, other_total
        FROM public.rinovyx_order_financial_charge_components
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF tax_total <> NEW.tax_minor_units::numeric
         OR shipping_total <> NEW.shipping_minor_units::numeric
         OR other_total <> NEW.other_charge_minor_units::numeric THEN
        RAISE EXCEPTION 'OFG-02 payable charge components do not reconcile to snapshot header'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO audit_count
        FROM public.rinovyx_order_financial_calculation_audit
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND calculation_version = NEW.calculation_version
         AND discount_stacking_policy_version = NEW.discount_stacking_policy_version
         AND discount_allocation_algorithm = NEW.discount_allocation_algorithm;
      IF audit_count <> 1 THEN
        RAISE EXCEPTION 'OFG-02 requires exactly one matching calculation audit record'
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $function$;

    ALTER TABLE public.rinovyx_order_financial_item_allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_item_allocations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_item_allocations_tenant_scope
      ON public.rinovyx_order_financial_item_allocations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_discount_evaluations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_discount_evaluations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_discount_evaluations_tenant_scope
      ON public.rinovyx_order_financial_discount_evaluations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_discount_allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_discount_allocations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_discount_allocations_tenant_scope
      ON public.rinovyx_order_financial_discount_allocations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_charge_components ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_charge_components FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_charge_components_tenant_scope
      ON public.rinovyx_order_financial_charge_components
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_calculation_audit ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_calculation_audit FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_calculation_audit_tenant_scope
      ON public.rinovyx_order_financial_calculation_audit
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON public.rinovyx_order_financial_item_allocations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_discount_evaluations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_discount_allocations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_charge_components FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_calculation_audit FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_item_allocations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_discount_evaluations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_discount_allocations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_charge_components TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_calculation_audit TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_item_allocations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_discount_evaluations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_discount_allocations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_charge_components FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_calculation_audit FROM infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_ofg02_evidence_mutation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 048 is forward-only: dropping OFG-02 immutable financial evidence would destroy audit history.'
  );
};
),
      CONSTRAINT rinovyx_ofg02_charge_state_amount CHECK (
        (component_state = 'NOT_APPLICABLE' AND amount_minor_units IS NULL AND payable = false)
        OR (component_state = 'KNOWN_ZERO' AND amount_minor_units = 0)
        OR (component_state = 'KNOWN_NONZERO' AND amount_minor_units > 0)
      ),
      CONSTRAINT rinovyx_ofg02_charge_identity UNIQUE (tenant_id, snapshot_id, component_id),
      CONSTRAINT rinovyx_ofg02_charge_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE TABLE public.rinovyx_order_financial_calculation_audit (
      audit_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      calculation_version varchar(64) NOT NULL,
      discount_stacking_policy_version varchar(64) NOT NULL,
      discount_allocation_algorithm varchar(64) NOT NULL,
      input_digest varchar(256) NOT NULL CHECK (length(btrim(input_digest)) > 0),
      output_digest varchar(256) NOT NULL CHECK (length(btrim(output_digest)) > 0),
      actor_user_id text,
      correlation_id varchar(128) NOT NULL CHECK (length(btrim(correlation_id)) > 0),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_ofg02_calculation_audit_one
        UNIQUE (tenant_id, snapshot_id),
      CONSTRAINT rinovyx_ofg02_calculation_audit_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX OFG-02 financial evidence is immutable'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_ofg02_item_allocations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_item_allocations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_discount_evaluations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_discount_evaluations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_discount_allocations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_discount_allocations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_charge_components_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_charge_components
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_calculation_audit_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_calculation_audit
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_order_financial_snapshot()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      order_row record;
      item_count bigint;
      allocation_count bigint;
      gross_total numeric;
      discount_total numeric;
      net_total numeric;
      discount_eval_count bigint;
      discount_none_count bigint;
      discount_with_count bigint;
      discount_eval_total numeric;
      discount_alloc_count bigint;
      discount_alloc_total numeric;
      item_discount_alloc_total numeric;
      charge_count bigint;
      tax_total numeric;
      shipping_total numeric;
      other_total numeric;
      audit_count bigint;
      bad_count bigint;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Financial snapshot tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;

      SELECT status, subtotal_minor_units, total_minor_units,
             currency_code, currency_minor_unit_exponent
        INTO order_row
        FROM public.orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Financial snapshot order does not exist'
          USING ERRCODE = '23503';
      END IF;
      IF order_row.status <> 'draft' THEN
        RAISE EXCEPTION 'Financial snapshot must be created before order confirmation'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.calculation_version = 'legacy-subtotal-only-v1' THEN
        IF NEW.currency_code <> order_row.currency_code
           OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent
           OR NEW.merchandise_subtotal_minor_units <> order_row.subtotal_minor_units
           OR NEW.payable_total_minor_units <> order_row.total_minor_units THEN
          RAISE EXCEPTION 'Financial snapshot does not match the draft order currency and legacy totals'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.discount_minor_units <> 0 OR NEW.tax_minor_units <> 0
           OR NEW.shipping_minor_units <> 0 OR NEW.other_charge_minor_units <> 0
           OR NEW.payable_total_minor_units <> NEW.merchandise_subtotal_minor_units THEN
          RAISE EXCEPTION 'Legacy subtotal-only snapshot components must remain zero'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.completeness IS NOT NULL
           OR NEW.discount_allocation_algorithm IS NOT NULL
           OR NEW.discount_stacking_policy_version IS NOT NULL THEN
          RAISE EXCEPTION 'Legacy snapshot metadata must remain unset'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END IF;

      IF NEW.calculation_version <> 'ofg-02-deterministic-v1'
         OR NEW.completeness <> 'COMPLETE'
         OR NEW.discount_allocation_algorithm <> 'largest-remainder-item-id-v1'
         OR NEW.discount_stacking_policy_version IS NULL
         OR NEW.discount_stacking_policy_version !~ '^[a-z0-9][a-z0-9._-]{0,63}$' THEN
        RAISE EXCEPTION 'Unsupported or incomplete OFG-02 snapshot metadata'
          USING ERRCODE = '23514';
      END IF;
      IF NEW.currency_code <> order_row.currency_code
         OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'OFG-02 snapshot currency does not match the draft order'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO item_count
        FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      SELECT count(*),
             COALESCE(sum(gross_minor_units::numeric), 0),
             COALESCE(sum(discount_minor_units::numeric), 0),
             COALESCE(sum(net_merchandise_minor_units::numeric), 0)
        INTO allocation_count, gross_total, discount_total, net_total
        FROM public.rinovyx_order_financial_item_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF item_count = 0 OR allocation_count <> item_count THEN
        RAISE EXCEPTION 'OFG-02 requires exactly one item allocation for every frozen order item'
          USING ERRCODE = '23514';
      END IF;
      SELECT count(*) INTO bad_count
        FROM public.rinovyx_order_financial_item_allocations a
        JOIN public.order_items i
          ON i.tenant_id = a.tenant_id AND i.order_id = a.order_id
         AND i.order_item_id = a.order_item_id
       WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
         AND a.snapshot_id = NEW.snapshot_id
         AND (a.gross_minor_units::numeric <> i.unit_price_minor_units::numeric * i.quantity::numeric
           OR a.currency_code <> i.currency_code
           OR a.currency_minor_unit_exponent <> i.currency_minor_unit_exponent
           OR a.calculation_version <> NEW.calculation_version);
      IF bad_count <> 0 OR gross_total <> NEW.merchandise_subtotal_minor_units::numeric
         OR discount_total <> NEW.discount_minor_units::numeric
         OR net_total <> (NEW.merchandise_subtotal_minor_units::numeric - NEW.discount_minor_units::numeric) THEN
        RAISE EXCEPTION 'OFG-02 item allocations do not reconcile to frozen items and snapshot header'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*),
             count(*) FILTER (WHERE evaluation_status = 'evaluated_none'),
             count(*) FILTER (WHERE evaluation_status = 'evaluated_with_discounts'),
             COALESCE(sum(amount_minor_units::numeric), 0)
        INTO discount_eval_count, discount_none_count, discount_with_count, discount_eval_total
        FROM public.rinovyx_order_financial_discount_evaluations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND currency_code = NEW.currency_code
         AND currency_minor_unit_exponent = NEW.currency_minor_unit_exponent;
      IF discount_eval_count = 0
         OR (discount_none_count = 1 AND discount_with_count <> 0)
         OR (discount_with_count > 0 AND discount_none_count <> 0)
         OR (discount_none_count = 0 AND discount_with_count = 0)
         OR discount_eval_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'OFG-02 requires explicit, internally consistent discount evaluation evidence'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*), COALESCE(sum(allocated_minor_units::numeric), 0)
        INTO discount_alloc_count, discount_alloc_total
        FROM public.rinovyx_order_financial_discount_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF discount_with_count = 0 AND discount_alloc_count <> 0 THEN
        RAISE EXCEPTION 'No-discount evaluation cannot contain discount allocations'
          USING ERRCODE = '23514';
      END IF;
      IF discount_with_count > 0 THEN
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_evaluations d
         WHERE d.tenant_id = NEW.tenant_id AND d.order_id = NEW.order_id
           AND d.snapshot_id = NEW.snapshot_id
           AND d.evaluation_status = 'evaluated_with_discounts'
           AND (SELECT count(*) FROM public.rinovyx_order_financial_discount_allocations a
                 WHERE a.tenant_id = d.tenant_id AND a.order_id = d.order_id
                   AND a.snapshot_id = d.snapshot_id AND a.discount_id = d.discount_id) <> item_count;
        IF bad_count <> 0 THEN
          RAISE EXCEPTION 'Each evaluated discount must have an explicit allocation outcome for every order item'
            USING ERRCODE = '23514';
        END IF;
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_allocations a
          JOIN public.rinovyx_order_financial_discount_evaluations d
            ON d.tenant_id = a.tenant_id AND d.snapshot_id = a.snapshot_id
           AND d.discount_id = a.discount_id
         WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
           AND a.snapshot_id = NEW.snapshot_id
           AND (a.allocation_algorithm <> NEW.discount_allocation_algorithm
             OR a.remainder_rank < 0
             OR (NOT a.eligible AND a.allocated_minor_units <> 0));
        IF bad_count <> 0 THEN
          RAISE EXCEPTION 'Discount allocation evidence does not match its policy algorithm'
            USING ERRCODE = '23514';
        END IF;
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_evaluations d
         WHERE d.tenant_id = NEW.tenant_id AND d.order_id = NEW.order_id
           AND d.snapshot_id = NEW.snapshot_id
           AND d.evaluation_status = 'evaluated_with_discounts'
           AND (SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
                  FROM public.rinovyx_order_financial_discount_allocations a
                 WHERE a.tenant_id = d.tenant_id AND a.snapshot_id = d.snapshot_id
                   AND a.discount_id = d.discount_id) <> d.amount_minor_units::numeric;
        IF bad_count <> 0 OR discount_alloc_total <> NEW.discount_minor_units::numeric THEN
          RAISE EXCEPTION 'Per-discount allocations do not reconcile to evaluated discounts'
            USING ERRCODE = '23514';
        END IF;
      END IF;
      SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
        INTO item_discount_alloc_total
        FROM public.rinovyx_order_financial_discount_allocations a
       WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
         AND a.snapshot_id = NEW.snapshot_id;
      SELECT count(*) INTO bad_count
        FROM public.rinovyx_order_financial_item_allocations i
       WHERE i.tenant_id = NEW.tenant_id AND i.order_id = NEW.order_id
         AND i.snapshot_id = NEW.snapshot_id
         AND i.discount_minor_units::numeric <>
           (SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
              FROM public.rinovyx_order_financial_discount_allocations a
             WHERE a.tenant_id = i.tenant_id AND a.order_id = i.order_id
               AND a.snapshot_id = i.snapshot_id AND a.order_item_id = i.order_item_id);
      IF bad_count <> 0 OR item_discount_alloc_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'Per-item discount allocations do not reconcile to item financial allocations'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO charge_count
        FROM public.rinovyx_order_financial_charge_components
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND currency_code = NEW.currency_code
         AND currency_minor_unit_exponent = NEW.currency_minor_unit_exponent;
      IF charge_count = 0 THEN
        RAISE EXCEPTION 'OFG-02 requires explicit tax, shipping and other charge component evidence'
          USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                      WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                        AND snapshot_id = NEW.snapshot_id AND component_kind = 'tax')
         OR NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                           AND snapshot_id = NEW.snapshot_id AND component_kind = 'shipping')
         OR NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                           AND snapshot_id = NEW.snapshot_id AND component_kind = 'other') THEN
        RAISE EXCEPTION 'OFG-02 requires explicit component state for tax, shipping and other'
          USING ERRCODE = '23514';
      END IF;
      SELECT COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'tax' AND payable), 0),
             COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'shipping' AND payable), 0),
             COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'other' AND payable), 0)
        INTO tax_total, shipping_total, other_total
        FROM public.rinovyx_order_financial_charge_components
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF tax_total <> NEW.tax_minor_units::numeric
         OR shipping_total <> NEW.shipping_minor_units::numeric
         OR other_total <> NEW.other_charge_minor_units::numeric THEN
        RAISE EXCEPTION 'OFG-02 payable charge components do not reconcile to snapshot header'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO audit_count
        FROM public.rinovyx_order_financial_calculation_audit
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND calculation_version = NEW.calculation_version
         AND discount_stacking_policy_version = NEW.discount_stacking_policy_version
         AND discount_allocation_algorithm = NEW.discount_allocation_algorithm;
      IF audit_count <> 1 THEN
        RAISE EXCEPTION 'OFG-02 requires exactly one matching calculation audit record'
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $function$;

    ALTER TABLE public.rinovyx_order_financial_item_allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_item_allocations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_item_allocations_tenant_scope
      ON public.rinovyx_order_financial_item_allocations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_discount_evaluations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_discount_evaluations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_discount_evaluations_tenant_scope
      ON public.rinovyx_order_financial_discount_evaluations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_discount_allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_discount_allocations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_discount_allocations_tenant_scope
      ON public.rinovyx_order_financial_discount_allocations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_charge_components ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_charge_components FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_charge_components_tenant_scope
      ON public.rinovyx_order_financial_charge_components
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_calculation_audit ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_calculation_audit FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_calculation_audit_tenant_scope
      ON public.rinovyx_order_financial_calculation_audit
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON public.rinovyx_order_financial_item_allocations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_discount_evaluations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_discount_allocations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_charge_components FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_calculation_audit FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_item_allocations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_discount_evaluations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_discount_allocations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_charge_components TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_calculation_audit TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_item_allocations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_discount_evaluations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_discount_allocations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_charge_components FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_calculation_audit FROM infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_ofg02_evidence_mutation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 048 is forward-only: dropping OFG-02 immutable financial evidence would destroy audit history.'
  );
};
),
      evidence_ref varchar(256) NOT NULL CHECK (length(btrim(evidence_ref)) > 0),
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      CONSTRAINT rinovyx_ofg02_discount_evaluation_shape CHECK (
        (evaluation_status = 'evaluated_none' AND discount_id IS NULL
          AND amount_minor_units = 0 AND stacking_order IS NULL)
        OR
        (evaluation_status = 'evaluated_with_discounts' AND discount_id IS NOT NULL
          AND discount_id <> '' AND stacking_order IS NOT NULL AND stacking_order >= 0)
      ),
      CONSTRAINT rinovyx_ofg02_discount_evaluation_identity
        UNIQUE (tenant_id, snapshot_id, discount_id),
      CONSTRAINT rinovyx_ofg02_discount_evaluation_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE UNIQUE INDEX rinovyx_ofg02_discount_none_once
      ON public.rinovyx_order_financial_discount_evaluations(tenant_id, snapshot_id)
      WHERE evaluation_status = 'evaluated_none';

    CREATE TABLE public.rinovyx_order_financial_discount_allocations (
      discount_allocation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      discount_id varchar(128) NOT NULL,
      order_item_id uuid NOT NULL,
      eligible boolean NOT NULL,
      allocated_minor_units bigint NOT NULL CHECK (allocated_minor_units >= 0),
      remainder_numerator numeric(38,0) NOT NULL CHECK (remainder_numerator >= 0),
      remainder_rank integer NOT NULL CHECK (remainder_rank >= 0),
      allocation_algorithm varchar(64) NOT NULL,
      CONSTRAINT rinovyx_ofg02_discount_allocation_ineligible_zero
        CHECK (eligible OR allocated_minor_units = 0),
      CONSTRAINT rinovyx_ofg02_discount_allocation_identity
        UNIQUE (tenant_id, snapshot_id, discount_id, order_item_id),
      CONSTRAINT rinovyx_ofg02_discount_allocation_eval_fk
        FOREIGN KEY (tenant_id, snapshot_id, discount_id)
        REFERENCES public.rinovyx_order_financial_discount_evaluations(tenant_id, snapshot_id, discount_id)
        DEFERRABLE INITIALLY DEFERRED,
      CONSTRAINT rinovyx_ofg02_discount_allocation_item_fk
        FOREIGN KEY (tenant_id, snapshot_id, order_item_id)
        REFERENCES public.rinovyx_order_financial_item_allocations(tenant_id, snapshot_id, order_item_id)
        DEFERRABLE INITIALLY DEFERRED,
      CONSTRAINT rinovyx_ofg02_discount_allocation_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE TABLE public.rinovyx_order_financial_charge_components (
      component_row_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      component_id varchar(128) NOT NULL,
      component_kind varchar(16) NOT NULL CHECK (component_kind IN ('tax', 'shipping', 'other')),
      component_state varchar(16) NOT NULL
        CHECK (component_state IN ('KNOWN_ZERO', 'KNOWN_NONZERO', 'NOT_APPLICABLE')),
      amount_minor_units bigint,
      payable boolean NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      evidence_ref varchar(256) NOT NULL,
      policy_version varchar(64) NOT NULL,
      CONSTRAINT rinovyx_ofg02_charge_state_amount CHECK (
        (component_state = 'NOT_APPLICABLE' AND amount_minor_units IS NULL AND payable = false)
        OR (component_state = 'KNOWN_ZERO' AND amount_minor_units = 0)
        OR (component_state = 'KNOWN_NONZERO' AND amount_minor_units > 0)
      ),
      CONSTRAINT rinovyx_ofg02_charge_identity UNIQUE (tenant_id, snapshot_id, component_id),
      CONSTRAINT rinovyx_ofg02_charge_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE TABLE public.rinovyx_order_financial_calculation_audit (
      audit_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      snapshot_id uuid NOT NULL,
      calculation_version varchar(64) NOT NULL,
      discount_stacking_policy_version varchar(64) NOT NULL,
      discount_allocation_algorithm varchar(64) NOT NULL,
      input_digest varchar(256) NOT NULL CHECK (length(btrim(input_digest)) > 0),
      output_digest varchar(256) NOT NULL CHECK (length(btrim(output_digest)) > 0),
      actor_user_id text,
      correlation_id varchar(128) NOT NULL CHECK (length(btrim(correlation_id)) > 0),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_ofg02_calculation_audit_one
        UNIQUE (tenant_id, snapshot_id),
      CONSTRAINT rinovyx_ofg02_calculation_audit_parent_fk
        FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX OFG-02 financial evidence is immutable'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_ofg02_item_allocations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_item_allocations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_discount_evaluations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_discount_evaluations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_discount_allocations_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_discount_allocations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_charge_components_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_charge_components
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();
    CREATE TRIGGER rinovyx_ofg02_calculation_audit_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_calculation_audit
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation();

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_order_financial_snapshot()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      order_row record;
      item_count bigint;
      allocation_count bigint;
      gross_total numeric;
      discount_total numeric;
      net_total numeric;
      discount_eval_count bigint;
      discount_none_count bigint;
      discount_with_count bigint;
      discount_eval_total numeric;
      discount_alloc_count bigint;
      discount_alloc_total numeric;
      item_discount_alloc_total numeric;
      charge_count bigint;
      tax_total numeric;
      shipping_total numeric;
      other_total numeric;
      audit_count bigint;
      bad_count bigint;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Financial snapshot tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;

      SELECT status, subtotal_minor_units, total_minor_units,
             currency_code, currency_minor_unit_exponent
        INTO order_row
        FROM public.orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Financial snapshot order does not exist'
          USING ERRCODE = '23503';
      END IF;
      IF order_row.status <> 'draft' THEN
        RAISE EXCEPTION 'Financial snapshot must be created before order confirmation'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.calculation_version = 'legacy-subtotal-only-v1' THEN
        IF NEW.currency_code <> order_row.currency_code
           OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent
           OR NEW.merchandise_subtotal_minor_units <> order_row.subtotal_minor_units
           OR NEW.payable_total_minor_units <> order_row.total_minor_units THEN
          RAISE EXCEPTION 'Financial snapshot does not match the draft order currency and legacy totals'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.discount_minor_units <> 0 OR NEW.tax_minor_units <> 0
           OR NEW.shipping_minor_units <> 0 OR NEW.other_charge_minor_units <> 0
           OR NEW.payable_total_minor_units <> NEW.merchandise_subtotal_minor_units THEN
          RAISE EXCEPTION 'Legacy subtotal-only snapshot components must remain zero'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.completeness IS NOT NULL
           OR NEW.discount_allocation_algorithm IS NOT NULL
           OR NEW.discount_stacking_policy_version IS NOT NULL THEN
          RAISE EXCEPTION 'Legacy snapshot metadata must remain unset'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END IF;

      IF NEW.calculation_version <> 'ofg-02-deterministic-v1'
         OR NEW.completeness <> 'COMPLETE'
         OR NEW.discount_allocation_algorithm <> 'largest-remainder-item-id-v1'
         OR NEW.discount_stacking_policy_version IS NULL
         OR NEW.discount_stacking_policy_version !~ '^[a-z0-9][a-z0-9._-]{0,63}$' THEN
        RAISE EXCEPTION 'Unsupported or incomplete OFG-02 snapshot metadata'
          USING ERRCODE = '23514';
      END IF;
      IF NEW.currency_code <> order_row.currency_code
         OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'OFG-02 snapshot currency does not match the draft order'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO item_count
        FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      SELECT count(*),
             COALESCE(sum(gross_minor_units::numeric), 0),
             COALESCE(sum(discount_minor_units::numeric), 0),
             COALESCE(sum(net_merchandise_minor_units::numeric), 0)
        INTO allocation_count, gross_total, discount_total, net_total
        FROM public.rinovyx_order_financial_item_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF item_count = 0 OR allocation_count <> item_count THEN
        RAISE EXCEPTION 'OFG-02 requires exactly one item allocation for every frozen order item'
          USING ERRCODE = '23514';
      END IF;
      SELECT count(*) INTO bad_count
        FROM public.rinovyx_order_financial_item_allocations a
        JOIN public.order_items i
          ON i.tenant_id = a.tenant_id AND i.order_id = a.order_id
         AND i.order_item_id = a.order_item_id
       WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
         AND a.snapshot_id = NEW.snapshot_id
         AND (a.gross_minor_units::numeric <> i.unit_price_minor_units::numeric * i.quantity::numeric
           OR a.currency_code <> i.currency_code
           OR a.currency_minor_unit_exponent <> i.currency_minor_unit_exponent
           OR a.calculation_version <> NEW.calculation_version);
      IF bad_count <> 0 OR gross_total <> NEW.merchandise_subtotal_minor_units::numeric
         OR discount_total <> NEW.discount_minor_units::numeric
         OR net_total <> (NEW.merchandise_subtotal_minor_units::numeric - NEW.discount_minor_units::numeric) THEN
        RAISE EXCEPTION 'OFG-02 item allocations do not reconcile to frozen items and snapshot header'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*),
             count(*) FILTER (WHERE evaluation_status = 'evaluated_none'),
             count(*) FILTER (WHERE evaluation_status = 'evaluated_with_discounts'),
             COALESCE(sum(amount_minor_units::numeric), 0)
        INTO discount_eval_count, discount_none_count, discount_with_count, discount_eval_total
        FROM public.rinovyx_order_financial_discount_evaluations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND currency_code = NEW.currency_code
         AND currency_minor_unit_exponent = NEW.currency_minor_unit_exponent;
      IF discount_eval_count = 0
         OR (discount_none_count = 1 AND discount_with_count <> 0)
         OR (discount_with_count > 0 AND discount_none_count <> 0)
         OR (discount_none_count = 0 AND discount_with_count = 0)
         OR discount_eval_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'OFG-02 requires explicit, internally consistent discount evaluation evidence'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*), COALESCE(sum(allocated_minor_units::numeric), 0)
        INTO discount_alloc_count, discount_alloc_total
        FROM public.rinovyx_order_financial_discount_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF discount_with_count = 0 AND discount_alloc_count <> 0 THEN
        RAISE EXCEPTION 'No-discount evaluation cannot contain discount allocations'
          USING ERRCODE = '23514';
      END IF;
      IF discount_with_count > 0 THEN
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_evaluations d
         WHERE d.tenant_id = NEW.tenant_id AND d.order_id = NEW.order_id
           AND d.snapshot_id = NEW.snapshot_id
           AND d.evaluation_status = 'evaluated_with_discounts'
           AND (SELECT count(*) FROM public.rinovyx_order_financial_discount_allocations a
                 WHERE a.tenant_id = d.tenant_id AND a.order_id = d.order_id
                   AND a.snapshot_id = d.snapshot_id AND a.discount_id = d.discount_id) <> item_count;
        IF bad_count <> 0 THEN
          RAISE EXCEPTION 'Each evaluated discount must have an explicit allocation outcome for every order item'
            USING ERRCODE = '23514';
        END IF;
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_allocations a
          JOIN public.rinovyx_order_financial_discount_evaluations d
            ON d.tenant_id = a.tenant_id AND d.snapshot_id = a.snapshot_id
           AND d.discount_id = a.discount_id
         WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
           AND a.snapshot_id = NEW.snapshot_id
           AND (a.allocation_algorithm <> NEW.discount_allocation_algorithm
             OR a.remainder_rank < 0
             OR (NOT a.eligible AND a.allocated_minor_units <> 0));
        IF bad_count <> 0 THEN
          RAISE EXCEPTION 'Discount allocation evidence does not match its policy algorithm'
            USING ERRCODE = '23514';
        END IF;
        SELECT count(*) INTO bad_count
          FROM public.rinovyx_order_financial_discount_evaluations d
         WHERE d.tenant_id = NEW.tenant_id AND d.order_id = NEW.order_id
           AND d.snapshot_id = NEW.snapshot_id
           AND d.evaluation_status = 'evaluated_with_discounts'
           AND (SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
                  FROM public.rinovyx_order_financial_discount_allocations a
                 WHERE a.tenant_id = d.tenant_id AND a.snapshot_id = d.snapshot_id
                   AND a.discount_id = d.discount_id) <> d.amount_minor_units::numeric;
        IF bad_count <> 0 OR discount_alloc_total <> NEW.discount_minor_units::numeric THEN
          RAISE EXCEPTION 'Per-discount allocations do not reconcile to evaluated discounts'
            USING ERRCODE = '23514';
        END IF;
      END IF;
      SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
        INTO item_discount_alloc_total
        FROM public.rinovyx_order_financial_discount_allocations a
       WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
         AND a.snapshot_id = NEW.snapshot_id;
      SELECT count(*) INTO bad_count
        FROM public.rinovyx_order_financial_item_allocations i
       WHERE i.tenant_id = NEW.tenant_id AND i.order_id = NEW.order_id
         AND i.snapshot_id = NEW.snapshot_id
         AND i.discount_minor_units::numeric <>
           (SELECT COALESCE(sum(a.allocated_minor_units::numeric), 0)
              FROM public.rinovyx_order_financial_discount_allocations a
             WHERE a.tenant_id = i.tenant_id AND a.order_id = i.order_id
               AND a.snapshot_id = i.snapshot_id AND a.order_item_id = i.order_item_id);
      IF bad_count <> 0 OR item_discount_alloc_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'Per-item discount allocations do not reconcile to item financial allocations'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO charge_count
        FROM public.rinovyx_order_financial_charge_components
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND currency_code = NEW.currency_code
         AND currency_minor_unit_exponent = NEW.currency_minor_unit_exponent;
      IF charge_count = 0 THEN
        RAISE EXCEPTION 'OFG-02 requires explicit tax, shipping and other charge component evidence'
          USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                      WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                        AND snapshot_id = NEW.snapshot_id AND component_kind = 'tax')
         OR NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                           AND snapshot_id = NEW.snapshot_id AND component_kind = 'shipping')
         OR NOT EXISTS (SELECT 1 FROM public.rinovyx_order_financial_charge_components
                         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
                           AND snapshot_id = NEW.snapshot_id AND component_kind = 'other') THEN
        RAISE EXCEPTION 'OFG-02 requires explicit component state for tax, shipping and other'
          USING ERRCODE = '23514';
      END IF;
      SELECT COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'tax' AND payable), 0),
             COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'shipping' AND payable), 0),
             COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'other' AND payable), 0)
        INTO tax_total, shipping_total, other_total
        FROM public.rinovyx_order_financial_charge_components
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF tax_total <> NEW.tax_minor_units::numeric
         OR shipping_total <> NEW.shipping_minor_units::numeric
         OR other_total <> NEW.other_charge_minor_units::numeric THEN
        RAISE EXCEPTION 'OFG-02 payable charge components do not reconcile to snapshot header'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO audit_count
        FROM public.rinovyx_order_financial_calculation_audit
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND calculation_version = NEW.calculation_version
         AND discount_stacking_policy_version = NEW.discount_stacking_policy_version
         AND discount_allocation_algorithm = NEW.discount_allocation_algorithm;
      IF audit_count <> 1 THEN
        RAISE EXCEPTION 'OFG-02 requires exactly one matching calculation audit record'
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $function$;

    ALTER TABLE public.rinovyx_order_financial_item_allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_item_allocations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_item_allocations_tenant_scope
      ON public.rinovyx_order_financial_item_allocations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_discount_evaluations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_discount_evaluations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_discount_evaluations_tenant_scope
      ON public.rinovyx_order_financial_discount_evaluations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_discount_allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_discount_allocations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_discount_allocations_tenant_scope
      ON public.rinovyx_order_financial_discount_allocations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_charge_components ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_charge_components FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_charge_components_tenant_scope
      ON public.rinovyx_order_financial_charge_components
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_order_financial_calculation_audit ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_calculation_audit FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ofg02_calculation_audit_tenant_scope
      ON public.rinovyx_order_financial_calculation_audit
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON public.rinovyx_order_financial_item_allocations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_discount_evaluations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_discount_allocations FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_charge_components FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_order_financial_calculation_audit FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_item_allocations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_discount_evaluations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_discount_allocations TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_charge_components TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_calculation_audit TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_item_allocations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_discount_evaluations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_discount_allocations FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_charge_components FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_order_financial_calculation_audit FROM infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_ofg02_evidence_mutation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 048 is forward-only: dropping OFG-02 immutable financial evidence would destroy audit history.'
  );
};
