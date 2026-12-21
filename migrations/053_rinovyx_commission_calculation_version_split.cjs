exports.shorthands = undefined;

/**
 * Separates the financial evidence version (OFG-02) from the commission
 * calculation version. This preserves immutable financial snapshot provenance.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.rinovyx_commission_assessments
      ADD COLUMN commission_calculation_version varchar(64);
    ALTER TABLE public.rinovyx_commission_assessment_items
      ADD COLUMN commission_calculation_version varchar(64) NOT NULL
        DEFAULT 'category-commission-v1',
      ADD CONSTRAINT rinovyx_commission_assessment_item_calculation_version
        CHECK (commission_calculation_version = 'category-commission-v1');

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_category_commission_assessment()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      origin_value text;
      item_count bigint;
      assessment_item_count bigint;
      net_total numeric;
      commission_total numeric;
      distinct_rates bigint;
      only_rate integer;
    BEGIN
      IF NEW.commission_calculation_version IS DISTINCT FROM 'category-commission-v1' THEN
        RETURN NEW;
      END IF;

      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Category commission assessment tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;
      SELECT orders.order_origin INTO origin_value
        FROM public.orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      IF origin_value IS DISTINCT FROM 'storefront' THEN
        RAISE EXCEPTION 'Commission assessment requires proven RINOVYX storefront origin'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*) INTO item_count
        FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      SELECT count(*),
             COALESCE(sum(eligible_net_minor_units::numeric), 0),
             COALESCE(sum(commission_minor_units::numeric), 0),
             count(DISTINCT commission_rate_bps),
             min(commission_rate_bps)
        INTO assessment_item_count, net_total, commission_total, distinct_rates, only_rate
        FROM public.rinovyx_commission_assessment_items
       WHERE tenant_id = NEW.tenant_id AND assessment_id = NEW.assessment_id
         AND order_id = NEW.order_id
         AND financial_snapshot_id = NEW.financial_snapshot_id
         AND calculation_version = NEW.calculation_version
         AND commission_calculation_version = NEW.commission_calculation_version;
      IF item_count < 1 OR assessment_item_count <> item_count
         OR net_total <> NEW.eligible_net_minor_units::numeric
         OR commission_total <> NEW.commission_minor_units::numeric THEN
        RAISE EXCEPTION 'Category commission assessment does not reconcile to every order item'
          USING ERRCODE = '23514';
      END IF;
      IF (distinct_rates = 1 AND NEW.rate_bps IS DISTINCT FROM only_rate)
         OR (distinct_rates <> 1 AND NEW.rate_bps IS NOT NULL) THEN
        RAISE EXCEPTION 'Order commission rate header must be NULL for mixed category rates'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    COMMENT ON COLUMN public.rinovyx_commission_assessments.calculation_version IS
      'Immutable financial snapshot calculation version (for example ofg-02-deterministic-v1).';
    COMMENT ON COLUMN public.rinovyx_commission_assessments.commission_calculation_version IS
      'Independent commission algorithm version; category-commission-v1 for category-rate assessments.';
  `);
};

exports.down = () => {
  throw new Error('Migration 053 is forward-only to preserve immutable commission assessment evidence.');
};
