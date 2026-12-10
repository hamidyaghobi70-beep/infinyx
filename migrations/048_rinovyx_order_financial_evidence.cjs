exports.shorthands = undefined;

/**
 * RINOVYX OFG-02 immutable financial evidence.
 * Forward-only additive migration. Existing OFG-01 rows and legacy behavior
 * remain valid. Evidence children are inserted before the immutable header.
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
      UNIQUE (tenant_id, snapshot_id, order_item_id),
      CHECK (gross_minor_units::numeric - discount_minor_units::numeric = net_merchandise_minor_units::numeric),
      FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED,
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
      policy_version varchar(64) NOT NULL
        CHECK (policy_version ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
      evidence_ref varchar(256) NOT NULL CHECK (length(btrim(evidence_ref)) > 0),
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      UNIQUE (tenant_id, snapshot_id, discount_id),
      CHECK (
        (evaluation_status = 'evaluated_none' AND discount_id IS NULL
          AND amount_minor_units = 0 AND stacking_order IS NULL)
        OR
        (evaluation_status = 'evaluated_with_discounts' AND discount_id IS NOT NULL
          AND discount_id <> '' AND stacking_order IS NOT NULL AND stacking_order >= 0)
      ),
      FOREIGN KEY (tenant_id, order_id, snapshot_id)
        REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
        DEFERRABLE INITIALLY DEFERRED
    );

    CREATE UNIQUE INDEX rinovyx_ofg02_discount_none_once
      ON public.rinovyx_order_financial_discount_evaluations(tenant_id, snapshot_id)
      WHERE evaluation_status = 'evaluated_none';

    CREATE UNIQUE INDEX rinovyx_ofg02_discount_stacking_order_once
      ON public.rinovyx_order_financial_discount_evaluations(tenant_id, snapshot_id, stacking_order)
      WHERE evaluation_status = 'evaluated_with_discounts';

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
      UNIQUE (tenant_id, snapshot_id, discount_id, order_item_id),
      CHECK (eligible OR allocated_minor_units = 0),
      FOREIGN KEY (tenant_id, snapshot_id, discount_id)
        REFERENCES public.rinovyx_order_financial_discount_evaluations(tenant_id, snapshot_id, discount_id)
        DEFERRABLE INITIALLY DEFERRED,
      FOREIGN KEY (tenant_id, snapshot_id, order_item_id)
        REFERENCES public.rinovyx_order_financial_item_allocations(tenant_id, snapshot_id, order_item_id)
        DEFERRABLE INITIALLY DEFERRED,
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
      component_kind varchar(16) NOT NULL CHECK (component_kind IN (chr(116)||chr(97)||chr(120), chr(115)||chr(104)||chr(105)||chr(112)||chr(112)||chr(105)||chr(110)||chr(103), chr(111)||chr(116)||chr(104)||chr(101)||chr(114))),
      component_state varchar(16) NOT NULL
        CHECK (component_state IN (chr(75)||chr(78)||chr(79)||chr(87)||chr(78)||chr(95)||chr(90)||chr(69)||chr(82)||chr(79), chr(75)||chr(78)||chr(79)||chr(87)||chr(78)||chr(95)||chr(78)||chr(79)||chr(78)||chr(90)||chr(69)||chr(82)||chr(79), chr(78)||chr(79)||chr(84)||chr(95)||chr(65)||chr(80)||chr(80)||chr(76)||chr(73)||chr(67)||chr(65)||chr(66)||chr(76)||chr(69))),
      amount_minor_units bigint,
      payable boolean NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      evidence_ref varchar(256) NOT NULL CHECK (length(btrim(evidence_ref)) > 0),
      policy_version varchar(64) NOT NULL
        CHECK (policy_version ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
      UNIQUE (tenant_id, snapshot_id, component_id),
      CHECK (
        (component_state = 'NOT_APPLICABLE' AND amount_minor_units IS NULL AND payable = false)
        OR (component_state = 'KNOWN_ZERO' AND amount_minor_units IS NOT NULL AND amount_minor_units = 0)
        OR (component_state = 'KNOWN_NONZERO' AND amount_minor_units IS NOT NULL AND amount_minor_units > 0)
      ),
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
      UNIQUE (tenant_id, snapshot_id),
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

    CREATE FUNCTION public.reject_rinovyx_ofg02_evidence_after_header()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'OFG-02 evidence tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.rinovyx_order_financial_snapshots s
         WHERE s.tenant_id = NEW.tenant_id
           AND s.order_id = NEW.order_id
           AND s.snapshot_id = NEW.snapshot_id
      ) THEN
        RAISE EXCEPTION 'OFG-02 evidence cannot be appended after snapshot header creation'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    DO \$block\$
    DECLARE t text;
    BEGIN
      FOREACH t IN ARRAY ARRAY[
        'rinovyx_order_financial_item_allocations',
        'rinovyx_order_financial_discount_evaluations',
        'rinovyx_order_financial_discount_allocations',
        'rinovyx_order_financial_charge_components',
        'rinovyx_order_financial_calculation_audit'
      ] LOOP
        EXECUTE format(
          'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_mutation()',
          t || '_immutable', t
        );
        EXECUTE format(
          'CREATE TRIGGER %I BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ofg02_evidence_after_header()',
          t || '_before_header', t
        );
      END LOOP;
    END;
    \$block\$;

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_order_financial_snapshot()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      o record;
      item_n bigint;
      alloc_n bigint;
      gross_n numeric;
      discount_n numeric;
      net_n numeric;
      eval_n bigint;
      none_n bigint;
      applied_n bigint;
      eval_total numeric;
      discount_alloc_total numeric;
      item_discount_total numeric;
      bad_n bigint;
      tax_n numeric;
      ship_n numeric;
      other_n numeric;
      audit_n bigint;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Financial snapshot tenant context mismatch' USING ERRCODE = '42501';
      END IF;

      SELECT status, subtotal_minor_units, total_minor_units, currency_code,
             currency_minor_unit_exponent
        INTO o FROM public.orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Financial snapshot order does not exist' USING ERRCODE = '23503';
      END IF;
      IF o.status <> 'draft' THEN
        RAISE EXCEPTION 'Financial snapshot must be created before order confirmation' USING ERRCODE = '23514';
      END IF;

      IF NEW.calculation_version = 'legacy-subtotal-only-v1' THEN
        IF NEW.currency_code <> o.currency_code
           OR NEW.currency_minor_unit_exponent <> o.currency_minor_unit_exponent
           OR NEW.merchandise_subtotal_minor_units <> o.subtotal_minor_units
           OR NEW.payable_total_minor_units <> o.total_minor_units THEN
          RAISE EXCEPTION 'Financial snapshot does not match the draft order currency and legacy totals'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.discount_minor_units <> 0 OR NEW.tax_minor_units <> 0
           OR NEW.shipping_minor_units <> 0 OR NEW.other_charge_minor_units <> 0
           OR NEW.payable_total_minor_units <> NEW.merchandise_subtotal_minor_units THEN
          RAISE EXCEPTION 'Legacy subtotal-only snapshot components must remain zero' USING ERRCODE = '23514';
        END IF;
        IF NEW.completeness IS NOT NULL OR NEW.discount_allocation_algorithm IS NOT NULL
           OR NEW.discount_stacking_policy_version IS NOT NULL THEN
          RAISE EXCEPTION 'Legacy snapshot metadata must remain unset' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END IF;

      IF NEW.calculation_version <> 'ofg-02-deterministic-v1'
         OR NEW.completeness <> 'COMPLETE'
         OR NEW.discount_allocation_algorithm <> 'largest-remainder-item-id-v1'
         OR NEW.discount_stacking_policy_version IS NULL
         OR NEW.discount_stacking_policy_version !~ '^[a-z0-9][a-z0-9._-]{0,63}$'
         OR NEW.currency_code <> o.currency_code
         OR NEW.currency_minor_unit_exponent <> o.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'Unsupported, incomplete, or mismatched OFG-02 snapshot metadata'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO item_n FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      SELECT count(*), COALESCE(sum(gross_minor_units::numeric),0),
             COALESCE(sum(discount_minor_units::numeric),0),
             COALESCE(sum(net_merchandise_minor_units::numeric),0)
        INTO alloc_n, gross_n, discount_n, net_n
        FROM public.rinovyx_order_financial_item_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF item_n = 0 OR alloc_n <> item_n THEN
        RAISE EXCEPTION 'OFG-02 requires one allocation per frozen order item' USING ERRCODE = '23514';
      END IF;
      SELECT count(*) INTO bad_n
        FROM public.rinovyx_order_financial_item_allocations a
        JOIN public.order_items i
          ON i.tenant_id = a.tenant_id AND i.order_id = a.order_id
         AND i.order_item_id = a.order_item_id
       WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
         AND a.snapshot_id = NEW.snapshot_id
         AND (a.gross_minor_units::numeric <> i.line_total_minor_units::numeric
           OR a.currency_code <> i.currency_code
           OR a.currency_minor_unit_exponent <> i.currency_minor_unit_exponent
           OR a.calculation_version <> NEW.calculation_version);
      IF bad_n <> 0 OR gross_n <> NEW.merchandise_subtotal_minor_units::numeric
         OR discount_n <> NEW.discount_minor_units::numeric
         OR net_n <> (NEW.merchandise_subtotal_minor_units::numeric - NEW.discount_minor_units::numeric) THEN
        RAISE EXCEPTION 'OFG-02 item allocations do not reconcile' USING ERRCODE = '23514';
      END IF;

      SELECT count(*), count(*) FILTER (WHERE evaluation_status = 'evaluated_none'),
             count(*) FILTER (WHERE evaluation_status = 'evaluated_with_discounts'),
             COALESCE(sum(amount_minor_units::numeric),0)
        INTO eval_n, none_n, applied_n, eval_total
        FROM public.rinovyx_order_financial_discount_evaluations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      SELECT count(*) INTO bad_n
        FROM public.rinovyx_order_financial_discount_evaluations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND (currency_code <> NEW.currency_code
           OR currency_minor_unit_exponent <> NEW.currency_minor_unit_exponent
           OR policy_version <> NEW.discount_stacking_policy_version);
      IF eval_n = 0 OR bad_n <> 0
         OR (none_n = 1 AND applied_n <> 0)
         OR (applied_n > 0 AND none_n <> 0)
         OR eval_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'OFG-02 discount evaluation evidence is incomplete or inconsistent'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO bad_n
        FROM public.rinovyx_order_financial_discount_evaluations d
       WHERE d.tenant_id = NEW.tenant_id AND d.order_id = NEW.order_id
         AND d.snapshot_id = NEW.snapshot_id
         AND d.evaluation_status = 'evaluated_with_discounts'
         AND (SELECT count(*) FROM public.rinovyx_order_financial_discount_allocations a
               WHERE a.tenant_id = d.tenant_id AND a.snapshot_id = d.snapshot_id
                 AND a.discount_id = d.discount_id) <> item_n;
      IF bad_n <> 0 THEN
        RAISE EXCEPTION 'Each discount requires an allocation outcome for every item' USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO bad_n
        FROM public.rinovyx_order_financial_discount_allocations a
        JOIN public.rinovyx_order_financial_discount_evaluations d
          ON d.tenant_id = a.tenant_id AND d.snapshot_id = a.snapshot_id
         AND d.discount_id = a.discount_id
       WHERE a.tenant_id = NEW.tenant_id AND a.order_id = NEW.order_id
         AND a.snapshot_id = NEW.snapshot_id
         AND (a.allocation_algorithm <> NEW.discount_allocation_algorithm
           OR (NOT a.eligible AND a.allocated_minor_units <> 0));
      IF bad_n <> 0 THEN
        RAISE EXCEPTION 'Discount allocation policy evidence does not reconcile' USING ERRCODE = '23514';
      END IF;

      SELECT COALESCE(sum(allocated_minor_units::numeric),0)
        INTO discount_alloc_total
        FROM public.rinovyx_order_financial_discount_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF discount_alloc_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'Discount allocations do not reconcile to header discount' USING ERRCODE = '23514';
      END IF;
      SELECT count(*) INTO bad_n
        FROM public.rinovyx_order_financial_discount_evaluations d
       WHERE d.tenant_id = NEW.tenant_id AND d.order_id = NEW.order_id
         AND d.snapshot_id = NEW.snapshot_id
         AND d.evaluation_status = 'evaluated_with_discounts'
         AND (SELECT COALESCE(sum(a.allocated_minor_units::numeric),0)
                FROM public.rinovyx_order_financial_discount_allocations a
               WHERE a.tenant_id = d.tenant_id AND a.snapshot_id = d.snapshot_id
                 AND a.discount_id = d.discount_id) <> d.amount_minor_units::numeric;
      IF bad_n <> 0 THEN
        RAISE EXCEPTION 'Per-discount allocations do not reconcile' USING ERRCODE = '23514';
      END IF;
      SELECT COALESCE(sum(allocated_minor_units::numeric),0)
        INTO item_discount_total
        FROM public.rinovyx_order_financial_discount_allocations
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      SELECT count(*) INTO bad_n
        FROM public.rinovyx_order_financial_item_allocations i
       WHERE i.tenant_id = NEW.tenant_id AND i.order_id = NEW.order_id
         AND i.snapshot_id = NEW.snapshot_id
         AND i.discount_minor_units::numeric <>
           (SELECT COALESCE(sum(a.allocated_minor_units::numeric),0)
              FROM public.rinovyx_order_financial_discount_allocations a
             WHERE a.tenant_id = i.tenant_id AND a.order_id = i.order_id
               AND a.snapshot_id = i.snapshot_id AND a.order_item_id = i.order_item_id);
      IF bad_n <> 0 OR item_discount_total <> NEW.discount_minor_units::numeric THEN
        RAISE EXCEPTION 'Per-item discount allocations do not reconcile' USING ERRCODE = '23514';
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
        RAISE EXCEPTION 'OFG-02 requires explicit tax, shipping and other component evidence'
          USING ERRCODE = '23514';
      END IF;
      SELECT count(*) INTO bad_n
        FROM public.rinovyx_order_financial_charge_components
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND (currency_code <> NEW.currency_code
           OR currency_minor_unit_exponent <> NEW.currency_minor_unit_exponent);
      IF bad_n <> 0 THEN
        RAISE EXCEPTION 'Charge component currency does not match snapshot' USING ERRCODE = '23514';
      END IF;
      SELECT COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'tax' AND payable),0),
             COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'shipping' AND payable),0),
             COALESCE(sum(amount_minor_units::numeric) FILTER (WHERE component_kind = 'other' AND payable),0)
        INTO tax_n, ship_n, other_n
        FROM public.rinovyx_order_financial_charge_components
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id;
      IF tax_n <> NEW.tax_minor_units::numeric
         OR ship_n <> NEW.shipping_minor_units::numeric
         OR other_n <> NEW.other_charge_minor_units::numeric THEN
        RAISE EXCEPTION 'Payable charge components do not reconcile to snapshot header'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO audit_n
        FROM public.rinovyx_order_financial_calculation_audit
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.snapshot_id
         AND calculation_version = NEW.calculation_version
         AND discount_stacking_policy_version = NEW.discount_stacking_policy_version
         AND discount_allocation_algorithm = NEW.discount_allocation_algorithm;
      IF audit_n <> 1 THEN
        RAISE EXCEPTION 'OFG-02 requires one matching calculation audit record' USING ERRCODE = '23514';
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
    REVOKE ALL ON FUNCTION public.reject_rinovyx_ofg02_evidence_after_header() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 048 is forward-only: dropping OFG-02 immutable financial evidence would destroy audit history.'
  );
};
