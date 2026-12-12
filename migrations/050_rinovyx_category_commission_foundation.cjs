exports.shorthands = undefined;

/**
 * RINOVYX category commission foundation.
 *
 * Additive and forward-only. This migration does not backfill unknown product
 * categories, infer storefront origin, accept policy terms for a seller, or
 * create historical commission assessments.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_commission_policy_versions (
      policy_version varchar(64) PRIMARY KEY,
      title varchar(160) NOT NULL,
      terms_digest varchar(64) NOT NULL,
      effective_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_commission_policy_version_shape
        CHECK (policy_version ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
      CONSTRAINT rinovyx_commission_policy_title_shape
        CHECK (length(btrim(title)) BETWEEN 1 AND 160),
      CONSTRAINT rinovyx_commission_policy_digest_shape
        CHECK (terms_digest ~ '^[a-f0-9]{64}
    );

    CREATE TABLE public.rinovyx_commission_category_rates (
      policy_version varchar(64) NOT NULL,
      category_code varchar(64) NOT NULL,
      rate_bps integer NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (policy_version, category_code),
      FOREIGN KEY (policy_version)
        REFERENCES public.rinovyx_commission_policy_versions(policy_version)
        ON DELETE RESTRICT,
      CONSTRAINT rinovyx_commission_category_code_check CHECK (category_code IN (
        'jewelry_accessories',
        'apparel_bags_shoes',
        'decor_handicrafts_art',
        'cosmetics_personal_care',
        'home_kitchen',
        'furniture_large_appliances',
        'toys_children',
        'books_stationery_cultural',
        'food_home_made',
        'tools_equipment_parts',
        'mobile_computer_electronics'
      )),
      CONSTRAINT rinovyx_commission_category_rate_check CHECK (rate_bps BETWEEN 1 AND 10000)
    );

    INSERT INTO public.rinovyx_commission_policy_versions
      (policy_version, title, terms_digest, effective_at)
    VALUES (
      'pilot-2026-12-v1',
      'RINOVYX ten-store pilot category commission schedule',
      '5de47915579a7ad6476eeed1ac33bd2bfd720a4cc12c1b9055ecfc2451dbf3ef',
      '2026-12-12T00:00:00Z'
    );

    INSERT INTO public.rinovyx_commission_category_rates
      (policy_version, category_code, rate_bps)
    VALUES
      ('pilot-2026-12-v1', 'jewelry_accessories', 1000),
      ('pilot-2026-12-v1', 'apparel_bags_shoes', 1000),
      ('pilot-2026-12-v1', 'decor_handicrafts_art', 1000),
      ('pilot-2026-12-v1', 'cosmetics_personal_care', 800),
      ('pilot-2026-12-v1', 'home_kitchen', 800),
      ('pilot-2026-12-v1', 'furniture_large_appliances', 600),
      ('pilot-2026-12-v1', 'toys_children', 800),
      ('pilot-2026-12-v1', 'books_stationery_cultural', 600),
      ('pilot-2026-12-v1', 'food_home_made', 400),
      ('pilot-2026-12-v1', 'tools_equipment_parts', 700),
      ('pilot-2026-12-v1', 'mobile_computer_electronics', 500);

    CREATE FUNCTION public.reject_rinovyx_commission_policy_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX commission policy evidence is immutable'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_commission_policy_versions_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_commission_policy_versions
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_policy_mutation();
    CREATE TRIGGER rinovyx_commission_category_rates_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_commission_category_rates
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_policy_mutation();

    CREATE TABLE public.rinovyx_store_commission_policy_acceptances (
      acceptance_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
      policy_version varchar(64) NOT NULL
        REFERENCES public.rinovyx_commission_policy_versions(policy_version) ON DELETE RESTRICT,
      accepted_by_user_id uuid NOT NULL,
      accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      presented_terms_digest varchar(128) NOT NULL,
      UNIQUE (tenant_id, policy_version),
      UNIQUE (tenant_id, acceptance_id),
      CONSTRAINT rinovyx_commission_acceptance_digest_shape
        CHECK (presented_terms_digest ~ '^[a-f0-9]{64}$')
    );

    CREATE FUNCTION public.validate_rinovyx_commission_policy_acceptance()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE expected_digest text;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Commission policy acceptance tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;
      SELECT terms_digest INTO expected_digest
        FROM public.rinovyx_commission_policy_versions
       WHERE policy_version = NEW.policy_version;
      IF expected_digest IS NULL OR NEW.presented_terms_digest IS DISTINCT FROM expected_digest THEN
        RAISE EXCEPTION 'Seller acceptance must match the exact published commission policy terms'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE FUNCTION public.reject_rinovyx_commission_acceptance_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX seller commission policy acceptance is immutable'
        USING ERRCODE = '23514';
    END;
    $function$;
    CREATE TRIGGER rinovyx_commission_policy_acceptance_validate
      BEFORE INSERT ON public.rinovyx_store_commission_policy_acceptances
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_commission_policy_acceptance();
    CREATE TRIGGER rinovyx_commission_policy_acceptance_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_store_commission_policy_acceptances
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_acceptance_mutation();

    ALTER TABLE public.products
      ADD COLUMN category_code varchar(64);
    ALTER TABLE public.products
      ADD CONSTRAINT products_category_code_check CHECK (
        category_code IS NULL OR category_code IN (
          'jewelry_accessories',
          'apparel_bags_shoes',
          'decor_handicrafts_art',
          'cosmetics_personal_care',
          'home_kitchen',
          'furniture_large_appliances',
          'toys_children',
          'books_stationery_cultural',
          'food_home_made',
          'tools_equipment_parts',
          'mobile_computer_electronics'
        )
      );

    ALTER TABLE public.order_items
      ADD COLUMN category_code varchar(64),
      ADD COLUMN commission_rate_bps integer,
      ADD COLUMN commission_policy_version varchar(64),
      ADD CONSTRAINT order_items_commission_category_check CHECK (
        category_code IS NULL OR category_code IN (
          'jewelry_accessories',
          'apparel_bags_shoes',
          'decor_handicrafts_art',
          'cosmetics_personal_care',
          'home_kitchen',
          'furniture_large_appliances',
          'toys_children',
          'books_stationery_cultural',
          'food_home_made',
          'tools_equipment_parts',
          'mobile_computer_electronics'
        )
      ),
      ADD CONSTRAINT order_items_commission_snapshot_pair CHECK (
        (category_code IS NULL AND commission_rate_bps IS NULL AND commission_policy_version IS NULL)
        OR
        (category_code IS NOT NULL AND commission_rate_bps IS NOT NULL
          AND commission_rate_bps BETWEEN 1 AND 10000
          AND commission_policy_version IS NOT NULL)
      ),
      ADD CONSTRAINT order_items_commission_policy_fk
        FOREIGN KEY (commission_policy_version, category_code)
        REFERENCES public.rinovyx_commission_category_rates(policy_version, category_code)
        ON DELETE RESTRICT;

    ALTER TABLE public.orders
      ADD COLUMN order_origin varchar(24),
      ADD CONSTRAINT orders_order_origin_check CHECK (
        order_origin IS NULL OR order_origin IN ('storefront', 'merchant_panel', 'platform_admin', 'import')
      );

    ALTER TABLE public.rinovyx_commission_assessments
      ALTER COLUMN rate_bps DROP NOT NULL;

    CREATE TABLE public.rinovyx_commission_assessment_items (
      assessment_item_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      assessment_id uuid NOT NULL,
      order_id uuid NOT NULL,
      order_item_id uuid NOT NULL,
      financial_snapshot_id uuid NOT NULL,
      calculation_version varchar(64) NOT NULL,
      category_code varchar(64) NOT NULL,
      commission_rate_bps integer NOT NULL,
      commission_policy_version varchar(64) NOT NULL,
      eligible_net_minor_units bigint NOT NULL,
      commission_numerator numeric(38,0) NOT NULL,
      commission_minor_units bigint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (tenant_id, assessment_id, order_item_id),
      FOREIGN KEY (tenant_id, assessment_id)
        REFERENCES public.rinovyx_commission_assessments(tenant_id, assessment_id)
        DEFERRABLE INITIALLY DEFERRED,
      FOREIGN KEY (tenant_id, order_id, order_item_id)
        REFERENCES public.order_items(tenant_id, order_id, order_item_id)
        ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id, financial_snapshot_id, order_item_id)
        REFERENCES public.rinovyx_order_financial_item_allocations(tenant_id, snapshot_id, order_item_id)
        ON DELETE RESTRICT,
      FOREIGN KEY (commission_policy_version, category_code)
        REFERENCES public.rinovyx_commission_category_rates(policy_version, category_code)
        ON DELETE RESTRICT,
      CONSTRAINT rinovyx_commission_assessment_item_amounts CHECK (
        eligible_net_minor_units >= 0
        AND commission_numerator = eligible_net_minor_units::numeric * commission_rate_bps::numeric
        AND commission_minor_units >= 0
      ),
      CONSTRAINT rinovyx_commission_assessment_item_rate CHECK (commission_rate_bps BETWEEN 1 AND 10000)
    );

    CREATE FUNCTION public.reject_rinovyx_commission_assessment_item_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX commission assessment item evidence is immutable'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE FUNCTION public.validate_rinovyx_commission_assessment_item()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      item_row record;
      allocation_row record;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Commission assessment item tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.rinovyx_commission_assessments a
         WHERE a.tenant_id = NEW.tenant_id AND a.assessment_id = NEW.assessment_id
      ) THEN
        RAISE EXCEPTION 'Commission assessment item evidence must precede its immutable header'
          USING ERRCODE = '23514';
      END IF;

      SELECT category_code, commission_rate_bps, commission_policy_version
        INTO item_row
        FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND order_item_id = NEW.order_item_id;
      IF NOT FOUND
         OR item_row.category_code IS DISTINCT FROM NEW.category_code
         OR item_row.commission_rate_bps IS DISTINCT FROM NEW.commission_rate_bps
         OR item_row.commission_policy_version IS DISTINCT FROM NEW.commission_policy_version THEN
        RAISE EXCEPTION 'Commission item does not match the order item category and rate snapshot'
          USING ERRCODE = '23514';
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM public.rinovyx_store_commission_policy_acceptances accepted
         WHERE accepted.tenant_id = NEW.tenant_id
           AND accepted.policy_version = NEW.commission_policy_version
      ) THEN
        RAISE EXCEPTION 'Seller has not accepted the commission policy version'
          USING ERRCODE = '23514';
      END IF;

      SELECT order_id, net_merchandise_minor_units, calculation_version
        INTO allocation_row
        FROM public.rinovyx_order_financial_item_allocations
       WHERE tenant_id = NEW.tenant_id
         AND snapshot_id = NEW.financial_snapshot_id
         AND order_item_id = NEW.order_item_id;
      IF NOT FOUND
         OR allocation_row.order_id <> NEW.order_id
         OR allocation_row.calculation_version <> NEW.calculation_version
         OR allocation_row.net_merchandise_minor_units <> NEW.eligible_net_minor_units THEN
        RAISE EXCEPTION 'Commission item basis does not match immutable OFG-02 item allocation'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_commission_assessment_items_validate
      BEFORE INSERT ON public.rinovyx_commission_assessment_items
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_commission_assessment_item();
    CREATE TRIGGER rinovyx_commission_assessment_items_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_commission_assessment_items
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_assessment_item_mutation();

    CREATE FUNCTION public.validate_rinovyx_category_commission_assessment()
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
         AND calculation_version = NEW.calculation_version;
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

    CREATE TRIGGER a_rinovyx_category_commission_assessment_validate
      BEFORE INSERT ON public.rinovyx_commission_assessments
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_category_commission_assessment();

    ALTER TABLE public.rinovyx_store_commission_policy_acceptances ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_store_commission_policy_acceptances FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_store_commission_policy_acceptance_tenant_scope
      ON public.rinovyx_store_commission_policy_acceptances
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_commission_assessment_items ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_commission_assessment_items FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_commission_assessment_items_tenant_scope
      ON public.rinovyx_commission_assessment_items
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON public.rinovyx_commission_policy_versions FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_commission_category_rates FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_store_commission_policy_acceptances FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_commission_assessment_items FROM PUBLIC;
    GRANT SELECT ON public.rinovyx_commission_policy_versions TO infinyx_app;
    GRANT SELECT ON public.rinovyx_commission_category_rates TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_store_commission_policy_acceptances TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_commission_assessment_items TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_store_commission_policy_acceptances FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_commission_assessment_items FROM infinyx_app;

    REVOKE ALL ON FUNCTION public.reject_rinovyx_commission_policy_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_commission_acceptance_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_commission_policy_acceptance() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_commission_assessment_item_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_commission_assessment_item() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_category_commission_assessment() FROM PUBLIC;

    COMMENT ON COLUMN public.products.category_code
      IS 'Nullable for legacy products; no category or commission rate is inferred for NULL.';
    COMMENT ON COLUMN public.order_items.category_code
      IS 'Category captured from the product at order-item creation; NULL legacy items are not category-commissionable.';
    COMMENT ON COLUMN public.order_items.commission_rate_bps
      IS 'Rate captured from the accepted immutable policy version for this order item.';
    COMMENT ON COLUMN public.order_items.commission_policy_version
      IS 'Accepted immutable policy version captured with this order item.';
    COMMENT ON COLUMN public.orders.order_origin
      IS 'Server-owned order origin. Only storefront orders may receive category commission; NULL preserves unknown legacy origin.';
    COMMENT ON TABLE public.rinovyx_commission_assessment_items
      IS 'Immutable per-order-item category, rate, financial basis and allocated commission evidence.';
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 050 is forward-only: removing category policy acceptance and commission evidence would weaken financial audit history.'
  );
};
)
    );

    CREATE TABLE public.rinovyx_commission_category_rates (
      policy_version varchar(64) NOT NULL,
      category_code varchar(64) NOT NULL,
      rate_bps integer NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (policy_version, category_code),
      FOREIGN KEY (policy_version)
        REFERENCES public.rinovyx_commission_policy_versions(policy_version)
        ON DELETE RESTRICT,
      CONSTRAINT rinovyx_commission_category_code_check CHECK (category_code IN (
        'jewelry_accessories',
        'apparel_bags_shoes',
        'decor_handicrafts_art',
        'cosmetics_personal_care',
        'home_kitchen',
        'furniture_large_appliances',
        'toys_children',
        'books_stationery_cultural',
        'food_home_made',
        'tools_equipment_parts',
        'mobile_computer_electronics'
      )),
      CONSTRAINT rinovyx_commission_category_rate_check CHECK (rate_bps BETWEEN 1 AND 10000)
    );

    INSERT INTO public.rinovyx_commission_policy_versions
      (policy_version, title, effective_at)
    VALUES ('pilot-2026-12-v1', 'RINOVYX ten-store pilot category commission schedule', '2026-12-12T00:00:00Z');

    INSERT INTO public.rinovyx_commission_category_rates
      (policy_version, category_code, rate_bps)
    VALUES
      ('pilot-2026-12-v1', 'jewelry_accessories', 1000),
      ('pilot-2026-12-v1', 'apparel_bags_shoes', 1000),
      ('pilot-2026-12-v1', 'decor_handicrafts_art', 1000),
      ('pilot-2026-12-v1', 'cosmetics_personal_care', 800),
      ('pilot-2026-12-v1', 'home_kitchen', 800),
      ('pilot-2026-12-v1', 'furniture_large_appliances', 600),
      ('pilot-2026-12-v1', 'toys_children', 800),
      ('pilot-2026-12-v1', 'books_stationery_cultural', 600),
      ('pilot-2026-12-v1', 'food_home_made', 400),
      ('pilot-2026-12-v1', 'tools_equipment_parts', 700),
      ('pilot-2026-12-v1', 'mobile_computer_electronics', 500);

    CREATE FUNCTION public.reject_rinovyx_commission_policy_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX commission policy evidence is immutable'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rinovyx_commission_policy_versions_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_commission_policy_versions
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_policy_mutation();
    CREATE TRIGGER rinovyx_commission_category_rates_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_commission_category_rates
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_policy_mutation();

    CREATE TABLE public.rinovyx_store_commission_policy_acceptances (
      acceptance_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
      policy_version varchar(64) NOT NULL
        REFERENCES public.rinovyx_commission_policy_versions(policy_version) ON DELETE RESTRICT,
      accepted_by_user_id uuid NOT NULL,
      accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      presented_terms_digest varchar(128) NOT NULL,
      UNIQUE (tenant_id, policy_version),
      UNIQUE (tenant_id, acceptance_id),
      CONSTRAINT rinovyx_commission_acceptance_digest_shape
        CHECK (presented_terms_digest ~ '^[a-f0-9]{64}$')
    );

    CREATE FUNCTION public.reject_rinovyx_commission_acceptance_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX seller commission policy acceptance is immutable'
        USING ERRCODE = '23514';
    END;
    $function$;
    CREATE TRIGGER rinovyx_commission_policy_acceptance_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_store_commission_policy_acceptances
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_acceptance_mutation();

    ALTER TABLE public.products
      ADD COLUMN category_code varchar(64);
    ALTER TABLE public.products
      ADD CONSTRAINT products_category_code_check CHECK (
        category_code IS NULL OR category_code IN (
          'jewelry_accessories',
          'apparel_bags_shoes',
          'decor_handicrafts_art',
          'cosmetics_personal_care',
          'home_kitchen',
          'furniture_large_appliances',
          'toys_children',
          'books_stationery_cultural',
          'food_home_made',
          'tools_equipment_parts',
          'mobile_computer_electronics'
        )
      );

    ALTER TABLE public.order_items
      ADD COLUMN category_code varchar(64),
      ADD COLUMN commission_rate_bps integer,
      ADD COLUMN commission_policy_version varchar(64),
      ADD CONSTRAINT order_items_commission_category_check CHECK (
        category_code IS NULL OR category_code IN (
          'jewelry_accessories',
          'apparel_bags_shoes',
          'decor_handicrafts_art',
          'cosmetics_personal_care',
          'home_kitchen',
          'furniture_large_appliances',
          'toys_children',
          'books_stationery_cultural',
          'food_home_made',
          'tools_equipment_parts',
          'mobile_computer_electronics'
        )
      ),
      ADD CONSTRAINT order_items_commission_snapshot_pair CHECK (
        (category_code IS NULL AND commission_rate_bps IS NULL AND commission_policy_version IS NULL)
        OR
        (category_code IS NOT NULL AND commission_rate_bps BETWEEN 1 AND 10000
          AND commission_policy_version IS NOT NULL)
      ),
      ADD CONSTRAINT order_items_commission_policy_fk
        FOREIGN KEY (commission_policy_version, category_code)
        REFERENCES public.rinovyx_commission_category_rates(policy_version, category_code)
        ON DELETE RESTRICT;

    ALTER TABLE public.orders
      ADD COLUMN order_origin varchar(24),
      ADD CONSTRAINT orders_order_origin_check CHECK (
        order_origin IS NULL OR order_origin IN ('storefront', 'merchant_panel', 'platform_admin', 'import')
      );

    ALTER TABLE public.rinovyx_commission_assessments
      ALTER COLUMN rate_bps DROP NOT NULL;

    CREATE TABLE public.rinovyx_commission_assessment_items (
      assessment_item_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      assessment_id uuid NOT NULL,
      order_id uuid NOT NULL,
      order_item_id uuid NOT NULL,
      financial_snapshot_id uuid NOT NULL,
      calculation_version varchar(64) NOT NULL,
      category_code varchar(64) NOT NULL,
      commission_rate_bps integer NOT NULL,
      commission_policy_version varchar(64) NOT NULL,
      eligible_net_minor_units bigint NOT NULL,
      commission_numerator numeric(38,0) NOT NULL,
      commission_minor_units bigint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (tenant_id, assessment_id, order_item_id),
      FOREIGN KEY (tenant_id, assessment_id)
        REFERENCES public.rinovyx_commission_assessments(tenant_id, assessment_id)
        DEFERRABLE INITIALLY DEFERRED,
      FOREIGN KEY (tenant_id, order_id, order_item_id)
        REFERENCES public.order_items(tenant_id, order_id, order_item_id)
        ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id, financial_snapshot_id, order_item_id)
        REFERENCES public.rinovyx_order_financial_item_allocations(tenant_id, snapshot_id, order_item_id)
        ON DELETE RESTRICT,
      FOREIGN KEY (commission_policy_version, category_code)
        REFERENCES public.rinovyx_commission_category_rates(policy_version, category_code)
        ON DELETE RESTRICT,
      CONSTRAINT rinovyx_commission_assessment_item_amounts CHECK (
        eligible_net_minor_units >= 0
        AND commission_numerator = eligible_net_minor_units::numeric * commission_rate_bps::numeric
        AND commission_minor_units >= 0
      ),
      CONSTRAINT rinovyx_commission_assessment_item_rate CHECK (commission_rate_bps BETWEEN 1 AND 10000)
    );

    CREATE FUNCTION public.reject_rinovyx_commission_assessment_item_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX commission assessment item evidence is immutable'
        USING ERRCODE = '23514';
    END;
    $function$;

    CREATE FUNCTION public.validate_rinovyx_commission_assessment_item()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      item_row record;
      allocation_row record;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
        RAISE EXCEPTION 'Commission assessment item tenant context mismatch'
          USING ERRCODE = '42501';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.rinovyx_commission_assessments a
         WHERE a.tenant_id = NEW.tenant_id AND a.assessment_id = NEW.assessment_id
      ) THEN
        RAISE EXCEPTION 'Commission assessment item evidence must precede its immutable header'
          USING ERRCODE = '23514';
      END IF;

      SELECT category_code, commission_rate_bps, commission_policy_version
        INTO item_row
        FROM public.order_items
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
         AND order_item_id = NEW.order_item_id;
      IF NOT FOUND
         OR item_row.category_code IS DISTINCT FROM NEW.category_code
         OR item_row.commission_rate_bps IS DISTINCT FROM NEW.commission_rate_bps
         OR item_row.commission_policy_version IS DISTINCT FROM NEW.commission_policy_version THEN
        RAISE EXCEPTION 'Commission item does not match the order item category and rate snapshot'
          USING ERRCODE = '23514';
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM public.rinovyx_store_commission_policy_acceptances accepted
         WHERE accepted.tenant_id = NEW.tenant_id
           AND accepted.policy_version = NEW.commission_policy_version
      ) THEN
        RAISE EXCEPTION 'Seller has not accepted the commission policy version'
          USING ERRCODE = '23514';
      END IF;

      SELECT order_id, net_merchandise_minor_units, calculation_version
        INTO allocation_row
        FROM public.rinovyx_order_financial_item_allocations
       WHERE tenant_id = NEW.tenant_id
         AND snapshot_id = NEW.financial_snapshot_id
         AND order_item_id = NEW.order_item_id;
      IF NOT FOUND
         OR allocation_row.order_id <> NEW.order_id
         OR allocation_row.calculation_version <> NEW.calculation_version
         OR allocation_row.net_merchandise_minor_units <> NEW.eligible_net_minor_units THEN
        RAISE EXCEPTION 'Commission item basis does not match immutable OFG-02 item allocation'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_commission_assessment_items_validate
      BEFORE INSERT ON public.rinovyx_commission_assessment_items
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_commission_assessment_item();
    CREATE TRIGGER rinovyx_commission_assessment_items_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_commission_assessment_items
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_commission_assessment_item_mutation();

    CREATE FUNCTION public.validate_rinovyx_category_commission_assessment()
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
         AND calculation_version = NEW.calculation_version;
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

    CREATE TRIGGER a_rinovyx_category_commission_assessment_validate
      BEFORE INSERT ON public.rinovyx_commission_assessments
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_category_commission_assessment();

    ALTER TABLE public.rinovyx_store_commission_policy_acceptances ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_store_commission_policy_acceptances FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_store_commission_policy_acceptance_tenant_scope
      ON public.rinovyx_store_commission_policy_acceptances
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    ALTER TABLE public.rinovyx_commission_assessment_items ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_commission_assessment_items FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_commission_assessment_items_tenant_scope
      ON public.rinovyx_commission_assessment_items
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON public.rinovyx_commission_policy_versions FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_commission_category_rates FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_store_commission_policy_acceptances FROM PUBLIC;
    REVOKE ALL ON public.rinovyx_commission_assessment_items FROM PUBLIC;
    GRANT SELECT ON public.rinovyx_commission_policy_versions TO infinyx_app;
    GRANT SELECT ON public.rinovyx_commission_category_rates TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_store_commission_policy_acceptances TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_commission_assessment_items TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_store_commission_policy_acceptances FROM infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_commission_assessment_items FROM infinyx_app;

    REVOKE ALL ON FUNCTION public.reject_rinovyx_commission_policy_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_commission_acceptance_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_commission_assessment_item_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_commission_assessment_item() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_category_commission_assessment() FROM PUBLIC;

    COMMENT ON COLUMN public.products.category_code
      IS 'Nullable for legacy products; no category or commission rate is inferred for NULL.';
    COMMENT ON COLUMN public.order_items.category_code
      IS 'Category captured from the product at order-item creation; NULL legacy items are not category-commissionable.';
    COMMENT ON COLUMN public.order_items.commission_rate_bps
      IS 'Rate captured from the accepted immutable policy version for this order item.';
    COMMENT ON COLUMN public.order_items.commission_policy_version
      IS 'Accepted immutable policy version captured with this order item.';
    COMMENT ON COLUMN public.orders.order_origin
      IS 'Server-owned order origin. Only storefront orders may receive category commission; NULL preserves unknown legacy origin.';
    COMMENT ON TABLE public.rinovyx_commission_assessment_items
      IS 'Immutable per-order-item category, rate, financial basis and allocated commission evidence.';
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 050 is forward-only: removing category policy acceptance and commission evidence would weaken financial audit history.'
  );
};
