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

      SELECT snapshot_id, calculation_version, payable_total_minor_units,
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
         OR NEW.amount_minor_units <> snapshot_row.payable_total_minor_units
         OR NEW.currency_code <> snapshot_row.currency_code
         OR NEW.currency_minor_unit_exponent <> snapshot_row.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'Payment receipt must match its immutable financial snapshot payable and currency'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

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
