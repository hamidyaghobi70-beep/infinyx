exports.shorthands = undefined;

/**
 * Introduces the direct-settlement V1 seller policy as a new immutable version.
 * Preserves all v1/v2 acceptances and financial snapshots. V3 carries forward
 * the reviewed v2 rates and gross-before-discount basis, while replacing the
 * obsolete mediated-payment and automatic-suspension contract language.
 */
exports.up = pgm => {
  pgm.sql(`
    DO $guard$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM public.rinovyx_commission_policy_versions
         WHERE policy_version = 'pilot-2026-12-v3'
      ) THEN
        RAISE EXCEPTION 'V3 policy already exists; refusing duplicate policy publication.';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.rinovyx_commission_policy_versions
         WHERE policy_version = 'pilot-2026-12-v2'
           AND terms_digest = '2143d86523bb7236f1c3f94ba375325cade1bdf27cc2cc492e263b7a0a7ab2aa'
      ) THEN
        RAISE EXCEPTION 'Reviewed V2 source policy is missing or has an unexpected digest.';
      END IF;
      IF (
        SELECT count(*) FROM public.rinovyx_commission_category_rates
         WHERE policy_version = 'pilot-2026-12-v2'
      ) <> 13 THEN
        RAISE EXCEPTION 'Reviewed V2 category rate set is incomplete.';
      END IF;
    END;
    $guard$;

    INSERT INTO public.rinovyx_commission_policy_versions
      (policy_version, title, terms_digest, effective_at)
    VALUES (
      'pilot-2026-12-v3',
      'RINOVYX V1 direct-settlement seller commission terms',
      'bd926cf6d6ad09183b37d96dc00a7766743aef22561abc62127fbfc90b9672c0',
      clock_timestamp()
    );

    INSERT INTO public.rinovyx_commission_category_rates
      (policy_version, category_code, rate_bps)
    SELECT 'pilot-2026-12-v3', category_code, rate_bps
      FROM public.rinovyx_commission_category_rates
     WHERE policy_version = 'pilot-2026-12-v2';

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_commission_assessment_item()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      item_row record;
      allocation_row record;
      expected_basis bigint;
      gross_basis_policy boolean;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Commission assessment item tenant context mismatch' USING ERRCODE = '42501';
      END IF;
      IF EXISTS (SELECT 1 FROM public.rinovyx_commission_assessments a
                  WHERE a.tenant_id = NEW.tenant_id AND a.assessment_id = NEW.assessment_id) THEN
        RAISE EXCEPTION 'Commission assessment item evidence must precede its immutable header' USING ERRCODE = '23514';
      END IF;
      SELECT category_code, commission_rate_bps, commission_policy_version
        INTO item_row FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id AND order_item_id = NEW.order_item_id;
      IF NOT FOUND OR item_row.category_code IS DISTINCT FROM NEW.category_code
         OR item_row.commission_rate_bps IS DISTINCT FROM NEW.commission_rate_bps
         OR item_row.commission_policy_version IS DISTINCT FROM NEW.commission_policy_version THEN
        RAISE EXCEPTION 'Commission item does not match the order item category and rate snapshot' USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.rinovyx_store_commission_policy_acceptances accepted
                      WHERE accepted.tenant_id = NEW.tenant_id AND accepted.policy_version = NEW.commission_policy_version) THEN
        RAISE EXCEPTION 'Seller has not accepted the commission policy version' USING ERRCODE = '23514';
      END IF;
      SELECT order_id, gross_minor_units, net_merchandise_minor_units, calculation_version
        INTO allocation_row FROM public.rinovyx_order_financial_item_allocations
       WHERE tenant_id = NEW.tenant_id AND snapshot_id = NEW.financial_snapshot_id
         AND order_item_id = NEW.order_item_id;
      gross_basis_policy := NEW.commission_policy_version IN ('pilot-2026-12-v2', 'pilot-2026-12-v3');
      expected_basis := CASE WHEN gross_basis_policy
        THEN allocation_row.gross_minor_units ELSE allocation_row.net_merchandise_minor_units END;
      IF NOT FOUND OR allocation_row.order_id <> NEW.order_id
         OR allocation_row.calculation_version <> NEW.calculation_version
         OR allocation_row.net_merchandise_minor_units <> NEW.eligible_net_minor_units
         OR (gross_basis_policy AND NEW.commission_basis_minor_units IS NULL)
         OR (NEW.commission_basis_minor_units IS NOT NULL AND expected_basis <> NEW.commission_basis_minor_units) THEN
        RAISE EXCEPTION 'Commission item basis does not match immutable OFG-02 item allocation' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_category_commission_assessment()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      origin_value text;
      item_count bigint;
      assessment_item_count bigint;
      net_total numeric;
      basis_total numeric;
      commission_total numeric;
      distinct_rates bigint;
      only_rate integer;
      missing_gross_basis_count bigint;
    BEGIN
      IF NEW.commission_calculation_version IS DISTINCT FROM 'category-commission-v1' THEN
        RETURN NEW;
      END IF;
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Category commission assessment tenant context mismatch' USING ERRCODE = '42501';
      END IF;
      SELECT orders.order_origin INTO origin_value FROM public.orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      IF origin_value IS DISTINCT FROM 'storefront' THEN
        RAISE EXCEPTION 'Commission assessment requires proven RINOVYX storefront origin' USING ERRCODE = '23514';
      END IF;
      SELECT count(*) INTO item_count FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      SELECT count(*),
             COALESCE(sum(eligible_net_minor_units::numeric), 0),
             COALESCE(sum(COALESCE(commission_basis_minor_units, eligible_net_minor_units)::numeric), 0),
             COALESCE(sum(commission_minor_units::numeric), 0),
             count(DISTINCT commission_rate_bps),
             min(commission_rate_bps),
             count(*) FILTER (WHERE commission_policy_version IN ('pilot-2026-12-v2', 'pilot-2026-12-v3')
                                AND commission_basis_minor_units IS NULL)
        INTO assessment_item_count, net_total, basis_total, commission_total,
             distinct_rates, only_rate, missing_gross_basis_count
        FROM public.rinovyx_commission_assessment_items
       WHERE tenant_id = NEW.tenant_id AND assessment_id = NEW.assessment_id
         AND order_id = NEW.order_id AND financial_snapshot_id = NEW.financial_snapshot_id
         AND calculation_version = NEW.calculation_version
         AND commission_calculation_version = NEW.commission_calculation_version;
      IF item_count < 1 OR assessment_item_count <> item_count
         OR net_total <> NEW.eligible_net_minor_units::numeric
         OR basis_total <> COALESCE(NEW.commission_basis_minor_units, NEW.eligible_net_minor_units)::numeric
         OR commission_total <> NEW.commission_minor_units::numeric
         OR missing_gross_basis_count > 0 THEN
        RAISE EXCEPTION 'Category commission assessment does not reconcile to every order item' USING ERRCODE = '23514';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.rinovyx_commission_assessment_items
         WHERE tenant_id = NEW.tenant_id AND assessment_id = NEW.assessment_id
           AND commission_policy_version IN ('pilot-2026-12-v2', 'pilot-2026-12-v3')
      ) AND NEW.commission_basis_minor_units IS NULL THEN
        RAISE EXCEPTION 'V2/V3 commission assessment requires an explicit gross commission basis' USING ERRCODE = '23514';
      END IF;
      IF (distinct_rates = 1 AND NEW.rate_bps IS DISTINCT FROM only_rate)
         OR (distinct_rates <> 1 AND NEW.rate_bps IS NOT NULL) THEN
        RAISE EXCEPTION 'Order commission rate header must be NULL for mixed category rates' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;
  `);
};

exports.down = () => {
  throw new Error('Migration 077 is forward-only: it adds immutable seller terms and preserves prior policy acceptances.');
};
