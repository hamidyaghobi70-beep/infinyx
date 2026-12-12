exports.shorthands = undefined;

/**
 * Forward correction for RINOVYX pilot commission v2.
 * Preserves existing assessment values while naming their actual basis and
 * changes new storefront assessments to the Founder-approved pre-discount basis.
 * Refuses to alter the v2 terms fingerprint after any seller acceptance exists.
 */
exports.up = pgm => {
  pgm.sql(`
    DO $guard$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM public.rinovyx_store_commission_policy_acceptances
         WHERE policy_version = 'pilot-2026-12-v2'
      ) THEN
        RAISE EXCEPTION 'Cannot correct pilot-2026-12-v2 terms after seller acceptance; create a new policy version instead.';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.rinovyx_commission_policy_versions
         WHERE policy_version = 'pilot-2026-12-v2'
           AND terms_digest = '49a27cca2435acf4e04b3e8454f66555a24b4057f40b09806b79dd9928789812'
      ) THEN
        RAISE EXCEPTION 'Unexpected pilot-2026-12-v2 policy state; refusing to overwrite policy history.';
      END IF;
    END;
    $guard$;

    ALTER TABLE public.rinovyx_commission_assessments
      RENAME COLUMN eligible_net_minor_units TO commission_basis_minor_units;
    ALTER TABLE public.rinovyx_commission_assessment_items
      RENAME COLUMN eligible_net_minor_units TO commission_basis_minor_units;

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_commission_assessment_item()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE item_row record; allocation_row record;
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
      SELECT order_id,
             CASE WHEN NEW.commission_policy_version = 'pilot-2026-12-v2'
                  THEN gross_minor_units ELSE net_merchandise_minor_units END AS commission_basis_minor_units,
             calculation_version
        INTO allocation_row FROM public.rinovyx_order_financial_item_allocations
       WHERE tenant_id = NEW.tenant_id AND snapshot_id = NEW.financial_snapshot_id
         AND order_item_id = NEW.order_item_id;
      IF NOT FOUND OR allocation_row.order_id <> NEW.order_id
         OR allocation_row.calculation_version <> NEW.calculation_version
         OR allocation_row.commission_basis_minor_units <> NEW.commission_basis_minor_units THEN
        RAISE EXCEPTION 'Commission item basis does not match immutable gross merchandise allocation' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE OR REPLACE FUNCTION public.validate_rinovyx_category_commission_assessment()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE origin_value text; item_count bigint; assessment_item_count bigint;
            basis_total numeric; commission_total numeric; distinct_rates bigint; only_rate integer;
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
      SELECT count(*), COALESCE(sum(commission_basis_minor_units::numeric), 0),
             COALESCE(sum(commission_minor_units::numeric), 0),
             count(DISTINCT commission_rate_bps), min(commission_rate_bps)
        INTO assessment_item_count, basis_total, commission_total, distinct_rates, only_rate
        FROM public.rinovyx_commission_assessment_items
       WHERE tenant_id = NEW.tenant_id AND assessment_id = NEW.assessment_id
         AND order_id = NEW.order_id AND financial_snapshot_id = NEW.financial_snapshot_id
         AND calculation_version = NEW.calculation_version
         AND commission_calculation_version = NEW.commission_calculation_version;
      IF item_count < 1 OR assessment_item_count <> item_count
         OR basis_total <> NEW.commission_basis_minor_units::numeric
         OR commission_total <> NEW.commission_minor_units::numeric THEN
        RAISE EXCEPTION 'Category commission assessment does not reconcile to every order item' USING ERRCODE = '23514';
      END IF;
      IF (distinct_rates = 1 AND NEW.rate_bps IS DISTINCT FROM only_rate)
         OR (distinct_rates <> 1 AND NEW.rate_bps IS NOT NULL) THEN
        RAISE EXCEPTION 'Order commission rate header must be NULL for mixed category rates' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    DROP TRIGGER rinovyx_commission_policy_versions_immutable
      ON public.rinovyx_commission_policy_versions;
    UPDATE public.rinovyx_commission_policy_versions
       SET terms_digest = 'd148cfb549a80f772512194a69021277faae62202b5be10ef5290da3408e71c4'
     WHERE policy_version = 'pilot-2026-12-v2';
    CREATE TRIGGER rinovyx_commission_policy_versions_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_commission_policy_versions
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_policy_mutation();
  `);
};

exports.down = () => {
  throw new Error('Migration 057 is forward-only: it corrects immutable commission-basis semantics and policy evidence.');
};
