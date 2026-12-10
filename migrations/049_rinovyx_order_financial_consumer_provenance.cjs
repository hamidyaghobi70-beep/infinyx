exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE public.rinovyx_order_payment_receipts
      ADD COLUMN financial_snapshot_id uuid,
      ADD COLUMN calculation_version varchar(64);

    ALTER TABLE public.rinovyx_order_payment_receipts
      ADD CONSTRAINT rinovyx_payment_receipt_snapshot_fk
      FOREIGN KEY (tenant_id, order_id, financial_snapshot_id)
      REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
      ON DELETE RESTRICT;

    ALTER TABLE public.rinovyx_commission_assessments
      ADD COLUMN financial_snapshot_id uuid,
      ADD COLUMN calculation_version varchar(64);

    ALTER TABLE public.rinovyx_commission_assessments
      ADD CONSTRAINT rinovyx_assessment_snapshot_fk
      FOREIGN KEY (tenant_id, order_id, financial_snapshot_id)
      REFERENCES public.rinovyx_order_financial_snapshots(tenant_id, order_id, snapshot_id)
      ON DELETE RESTRICT;

    ALTER TABLE public.rinovyx_order_payment_receipts
      ADD CONSTRAINT rinovyx_receipt_snapshot_provenance_pair
      CHECK ((financial_snapshot_id IS NULL AND calculation_version IS NULL)
          OR (financial_snapshot_id IS NOT NULL AND calculation_version IS NOT NULL));

    ALTER TABLE public.rinovyx_commission_assessments
      ADD CONSTRAINT rinovyx_assessment_snapshot_provenance_pair
      CHECK ((financial_snapshot_id IS NULL AND calculation_version IS NULL)
          OR (financial_snapshot_id IS NOT NULL AND calculation_version IS NOT NULL));

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_order_payment_receipt()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      order_row record;
      snapshot_row record;
    BEGIN
      SELECT status, total_minor_units, currency_code, currency_minor_unit_exponent
        INTO order_row
        FROM public.orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment receipt order does not exist'
          USING ERRCODE = '23503';
      END IF;
      IF order_row.status NOT IN ('confirmed', 'fulfilled') THEN
        RAISE EXCEPTION 'Payment receipt requires a confirmed or fulfilled order'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.financial_snapshot_id IS NULL THEN
        IF NEW.calculation_version IS NOT NULL
           OR NEW.amount_minor_units <> order_row.total_minor_units
           OR NEW.currency_code <> order_row.currency_code
           OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent THEN
          RAISE EXCEPTION 'Legacy payment receipt must match the legacy order total and currency'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END IF;

      SELECT snapshot_id, calculation_version, completeness, payable_total_minor_units,
             currency_code, currency_minor_unit_exponent
        INTO snapshot_row
        FROM public.rinovyx_order_financial_snapshots
       WHERE tenant_id = NEW.tenant_id
         AND order_id = NEW.order_id
         AND snapshot_id = NEW.financial_snapshot_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment receipt financial snapshot does not exist for this order'
          USING ERRCODE = '23503';
      END IF;
      IF NEW.calculation_version IS DISTINCT FROM snapshot_row.calculation_version
         OR (snapshot_row.calculation_version <> 'legacy-subtotal-only-v1'
             AND snapshot_row.completeness IS DISTINCT FROM 'COMPLETE')
         OR NEW.amount_minor_units <> snapshot_row.payable_total_minor_units
         OR NEW.currency_code <> snapshot_row.currency_code
         OR NEW.currency_minor_unit_exponent <> snapshot_row.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'Payment receipt must match its immutable financial snapshot payable and currency'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_commission_assessment_snapshot()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      snapshot_row record;
      allocation_row record;
      expected_items bigint;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Commission assessment tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.financial_snapshot_id IS NULL OR NEW.calculation_version IS NULL THEN
        RAISE EXCEPTION 'New commission assessments require financial snapshot provenance'
          USING ERRCODE = '23514';
      END IF;

      SELECT snapshot_id, calculation_version, completeness,
             merchandise_subtotal_minor_units, discount_minor_units, payable_total_minor_units,
             currency_code, currency_minor_unit_exponent
        INTO snapshot_row
        FROM public.rinovyx_order_financial_snapshots
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND snapshot_id = NEW.financial_snapshot_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Commission assessment snapshot does not belong to its order'
          USING ERRCODE = '23503';
      END IF;
      IF NEW.calculation_version IS DISTINCT FROM snapshot_row.calculation_version
         OR NEW.currency_code <> snapshot_row.currency_code
         OR NEW.currency_minor_unit_exponent <> snapshot_row.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'Commission assessment snapshot provenance or currency mismatch'
          USING ERRCODE = '23514';
      END IF;

      IF snapshot_row.calculation_version = 'legacy-subtotal-only-v1' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.rinovyx_order_payment_receipts receipt
           WHERE receipt.tenant_id = NEW.tenant_id
             AND receipt.order_id = NEW.order_id
             AND receipt.amount_minor_units = snapshot_row.payable_total_minor_units
             AND receipt.currency_code = snapshot_row.currency_code
             AND receipt.currency_minor_unit_exponent = snapshot_row.currency_minor_unit_exponent
             AND (receipt.financial_snapshot_id IS NULL
               OR (receipt.financial_snapshot_id = NEW.financial_snapshot_id
                 AND receipt.calculation_version = NEW.calculation_version))
        ) THEN
          RAISE EXCEPTION 'Legacy commission assessment requires a matching full-payment receipt'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.eligible_net_minor_units::numeric <>
           snapshot_row.merchandise_subtotal_minor_units::numeric - snapshot_row.discount_minor_units::numeric THEN
          RAISE EXCEPTION 'Legacy commission basis must match legacy net merchandise'
            USING ERRCODE = '23514';
        END IF;
      ELSE
        IF NOT EXISTS (
          SELECT 1 FROM public.rinovyx_order_payment_receipts receipt
           WHERE receipt.tenant_id = NEW.tenant_id
             AND receipt.order_id = NEW.order_id
             AND receipt.financial_snapshot_id = NEW.financial_snapshot_id
             AND receipt.calculation_version = NEW.calculation_version
             AND receipt.amount_minor_units = snapshot_row.payable_total_minor_units
             AND receipt.currency_code = snapshot_row.currency_code
             AND receipt.currency_minor_unit_exponent = snapshot_row.currency_minor_unit_exponent
        ) THEN
          RAISE EXCEPTION 'OFG-02 commission assessment requires a receipt for the same financial snapshot'
            USING ERRCODE = '23514';
        END IF;
        IF snapshot_row.completeness IS DISTINCT FROM 'COMPLETE' THEN
          RAISE EXCEPTION 'OFG-02 commission requires a COMPLETE financial snapshot'
            USING ERRCODE = '23514';
        END IF;
        SELECT count(*)::bigint AS item_count,
               COALESCE(sum(net_merchandise_minor_units::numeric), 0)::numeric AS net_minor_units
          INTO allocation_row
          FROM public.rinovyx_order_financial_item_allocations
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
           AND snapshot_id = NEW.financial_snapshot_id
           AND calculation_version = NEW.calculation_version;
        SELECT count(*)::bigint INTO expected_items
          FROM public.order_items
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
        IF allocation_row.item_count <> expected_items OR expected_items < 1
           OR allocation_row.net_minor_units <> NEW.eligible_net_minor_units::numeric THEN
          RAISE EXCEPTION 'OFG-02 commission basis does not reconcile to item-level net merchandise'
            USING ERRCODE = '23514';
        END IF;
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_commission_assessment_snapshot_validate
      BEFORE INSERT ON public.rinovyx_commission_assessments
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_commission_assessment_snapshot();

    REVOKE ALL ON FUNCTION public.validate_rinovyx_commission_assessment_snapshot() FROM PUBLIC;

    COMMENT ON COLUMN public.rinovyx_order_payment_receipts.financial_snapshot_id
      IS 'Immutable financial snapshot provenance for newly recorded receipts; NULL preserves historical legacy provenance.';
    COMMENT ON COLUMN public.rinovyx_order_payment_receipts.calculation_version
      IS 'Snapshot calculation version captured with the receipt; NULL only for legacy receipts.';
    COMMENT ON COLUMN public.rinovyx_commission_assessments.financial_snapshot_id
      IS 'Immutable financial snapshot provenance for newly assessed commission; NULL preserves historical assessments.';
    COMMENT ON COLUMN public.rinovyx_commission_assessments.calculation_version
      IS 'Snapshot calculation version used to derive eligible net merchandise.';
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 049 is forward-only: removing immutable receipt and commission provenance would weaken financial audit history.'
  );
};
