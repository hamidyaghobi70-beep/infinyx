exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_order_financial_snapshots (
      snapshot_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      merchandise_subtotal_minor_units bigint NOT NULL,
      discount_minor_units bigint NOT NULL DEFAULT 0,
      tax_minor_units bigint NOT NULL DEFAULT 0,
      shipping_minor_units bigint NOT NULL DEFAULT 0,
      other_charge_minor_units bigint NOT NULL DEFAULT 0,
      payable_total_minor_units bigint NOT NULL,
      calculation_version varchar(64) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_order_financial_snapshot_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_financial_snapshot_order_unique
        UNIQUE (tenant_id, order_id),
      CONSTRAINT rinovyx_order_financial_snapshot_identity_unique
        UNIQUE (tenant_id, snapshot_id),
      CONSTRAINT rinovyx_order_financial_snapshot_currency_check
        CHECK (currency_code ~ '^[A-Z]{3}$' AND currency_minor_unit_exponent BETWEEN 0 AND 3),
      CONSTRAINT rinovyx_order_financial_snapshot_amounts_check
        CHECK (
          merchandise_subtotal_minor_units >= 0
          AND discount_minor_units >= 0
          AND discount_minor_units <= merchandise_subtotal_minor_units
          AND tax_minor_units >= 0
          AND shipping_minor_units >= 0
          AND other_charge_minor_units >= 0
          AND payable_total_minor_units::numeric =
            merchandise_subtotal_minor_units::numeric
            - discount_minor_units::numeric
            + tax_minor_units::numeric
            + shipping_minor_units::numeric
            + other_charge_minor_units::numeric
          AND payable_total_minor_units >= 0
        ),
      CONSTRAINT rinovyx_order_financial_snapshot_version_check
        CHECK (calculation_version ~ '^[a-z0-9][a-z0-9._-]{0,63}$')
    );

    CREATE FUNCTION public.validate_rinovyx_order_financial_snapshot()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE order_row record;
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
      IF NEW.currency_code <> order_row.currency_code
         OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent
         OR NEW.merchandise_subtotal_minor_units <> order_row.subtotal_minor_units
         OR NEW.payable_total_minor_units <> order_row.total_minor_units THEN
        RAISE EXCEPTION 'Financial snapshot does not match the draft order currency and legacy totals'
          USING ERRCODE = '23514';
      END IF;
      IF NEW.calculation_version = 'legacy-subtotal-only-v1'
         AND (NEW.discount_minor_units <> 0 OR NEW.tax_minor_units <> 0
           OR NEW.shipping_minor_units <> 0 OR NEW.other_charge_minor_units <> 0
           OR NEW.payable_total_minor_units <> NEW.merchandise_subtotal_minor_units) THEN
        RAISE EXCEPTION 'Legacy subtotal-only snapshot components must remain zero'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_order_financial_snapshot_validate
      BEFORE INSERT ON public.rinovyx_order_financial_snapshots
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_order_financial_snapshot();

    CREATE FUNCTION public.reject_rinovyx_order_financial_snapshot_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX order financial snapshots are immutable';
    END;
    $function$;

    CREATE TRIGGER rinovyx_order_financial_snapshot_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_financial_snapshots
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_order_financial_snapshot_mutation();

    CREATE FUNCTION public.require_rinovyx_order_financial_snapshot_before_confirmation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF OLD.status = 'draft' AND NEW.status = 'confirmed'
         AND NOT EXISTS (
           SELECT 1
             FROM public.rinovyx_order_financial_snapshots AS snapshot
            WHERE snapshot.tenant_id = NEW.tenant_id
              AND snapshot.order_id = NEW.order_id
         ) THEN
        RAISE EXCEPTION 'Order confirmation requires an immutable financial snapshot'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER orders_require_financial_snapshot_before_confirmation
      BEFORE UPDATE OF status ON public.orders
      FOR EACH ROW EXECUTE FUNCTION public.require_rinovyx_order_financial_snapshot_before_confirmation();

    ALTER TABLE public.rinovyx_order_financial_snapshots ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_financial_snapshots FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_order_financial_snapshots_tenant_scope
      ON public.rinovyx_order_financial_snapshots
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    CREATE INDEX rinovyx_order_financial_snapshots_order_idx
      ON public.rinovyx_order_financial_snapshots(tenant_id, order_id, created_at DESC);

    REVOKE ALL ON public.rinovyx_order_financial_snapshots FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_order_financial_snapshots TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_order_financial_snapshots FROM infinyx_app;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_order_financial_snapshot() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_order_financial_snapshot_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.require_rinovyx_order_financial_snapshot_before_confirmation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 047 is forward-only: dropping immutable order financial snapshots would erase financial evidence.'
  );
};
