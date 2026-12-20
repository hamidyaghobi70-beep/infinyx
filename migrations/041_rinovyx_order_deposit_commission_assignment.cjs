exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE rinovyx_seller_commission_authorizations (
      tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
      seller_authorization_id varchar(120) NOT NULL,
      seller_authorization_version varchar(80) NOT NULL,
      seller_identity_reference varchar(120) NOT NULL,
      status text NOT NULL DEFAULT 'active',
      agreement_sha256 char(64) NOT NULL,
      signed_at timestamptz NOT NULL,
      effective_from timestamptz NOT NULL,
      effective_until timestamptz,
      revoked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (tenant_id, seller_authorization_id, seller_authorization_version),
      CONSTRAINT rinovyx_seller_authorization_status CHECK (status IN ('active','revoked')),
      CONSTRAINT rinovyx_seller_authorization_dates CHECK (
        (effective_until IS NULL OR effective_until > effective_from)
        AND ((status = 'active' AND revoked_at IS NULL)
          OR (status = 'revoked' AND revoked_at IS NOT NULL))
      ),
      CONSTRAINT rinovyx_seller_authorization_hash CHECK (agreement_sha256 ~ '^[0-9a-f]{64}$'),
      CONSTRAINT rinovyx_seller_authorization_identity CHECK (
        seller_authorization_id <> '' AND seller_authorization_version <> ''
        AND seller_identity_reference <> ''
      )
    );

    CREATE FUNCTION guard_rinovyx_seller_authorization_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Seller commission authorizations are retained for audit';
      END IF;
      IF OLD.status <> 'active' OR NEW.status <> 'revoked' OR NEW.revoked_at IS NULL
         OR (NEW.tenant_id, NEW.seller_authorization_id, NEW.seller_authorization_version,
             NEW.seller_identity_reference, NEW.agreement_sha256, NEW.signed_at,
             NEW.effective_from, NEW.effective_until, NEW.created_at)
            IS DISTINCT FROM
            (OLD.tenant_id, OLD.seller_authorization_id, OLD.seller_authorization_version,
             OLD.seller_identity_reference, OLD.agreement_sha256, OLD.signed_at,
             OLD.effective_from, OLD.effective_until, OLD.created_at) THEN
        RAISE EXCEPTION 'Seller authorization permits only one-way revocation';
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER rinovyx_seller_authorization_guard
      BEFORE UPDATE OR DELETE ON rinovyx_seller_commission_authorizations
      FOR EACH ROW EXECUTE FUNCTION guard_rinovyx_seller_authorization_mutation();

    CREATE TABLE rinovyx_commission_policy_rates (
      policy_version varchar(80) NOT NULL,
      category_id varchar(80) NOT NULL,
      rate_bps integer NOT NULL,
      status text NOT NULL DEFAULT 'approved',
      approval_document_sha256 char(64) NOT NULL,
      approved_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      approved_at timestamptz NOT NULL,
      effective_from timestamptz NOT NULL,
      effective_until timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (policy_version, category_id, rate_bps),
      CONSTRAINT rinovyx_commission_rate_value CHECK (rate_bps BETWEEN 1 AND 10000),
      CONSTRAINT rinovyx_commission_rate_status CHECK (status = 'approved'),
      CONSTRAINT rinovyx_commission_rate_dates CHECK (
        effective_until IS NULL OR effective_until > effective_from
      ),
      CONSTRAINT rinovyx_commission_rate_hash CHECK (
        approval_document_sha256 ~ '^[0-9a-f]{64}$'
      ),
      CONSTRAINT rinovyx_commission_rate_identity CHECK (policy_version <> '' AND category_id <> '')
    );

    CREATE FUNCTION reject_rinovyx_commission_policy_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'Approved commission policy rates are immutable; publish a new version';
    END;
    $function$;
    CREATE TRIGGER rinovyx_commission_policy_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_commission_policy_rates
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_commission_policy_mutation();

    CREATE TABLE rinovyx_buyer_deposit_terms (
      terms_version varchar(80) PRIMARY KEY,
      status text NOT NULL DEFAULT 'approved',
      terms_document_sha256 char(64) NOT NULL,
      approved_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      approved_at timestamptz NOT NULL,
      effective_from timestamptz NOT NULL,
      effective_until timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT rinovyx_deposit_terms_status CHECK (status = 'approved'),
      CONSTRAINT rinovyx_deposit_terms_dates CHECK (
        effective_until IS NULL OR effective_until > effective_from
      ),
      CONSTRAINT rinovyx_deposit_terms_hash CHECK (
        terms_document_sha256 ~ '^[0-9a-f]{64}$'
      ),
      CONSTRAINT rinovyx_deposit_terms_version CHECK (terms_version <> '')
    );

    CREATE FUNCTION reject_rinovyx_buyer_terms_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'Approved buyer deposit terms are immutable; publish a new version';
    END;
    $function$;
    CREATE TRIGGER rinovyx_buyer_deposit_terms_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_buyer_deposit_terms
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_buyer_terms_mutation();

    CREATE TABLE rinovyx_order_finance_snapshots (
      finance_snapshot_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      gross_total_minor_units bigint NOT NULL,
      deposit_minor_units bigint NOT NULL,
      seller_direct_balance_minor_units bigint NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      seller_authorization_id varchar(120) NOT NULL,
      seller_authorization_version varchar(80) NOT NULL,
      commission_policy_version varchar(80) NOT NULL,
      deposit_terms_version varchar(80) NOT NULL,
      attribution_reference varchar(200) NOT NULL,
      calculation_version varchar(40) NOT NULL,
      snapshotted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT rinovyx_order_finance_order_fk
        FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_finance_seller_authorization_fk
        FOREIGN KEY (tenant_id, seller_authorization_id, seller_authorization_version)
        REFERENCES rinovyx_seller_commission_authorizations
          (tenant_id, seller_authorization_id, seller_authorization_version) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_finance_deposit_terms_fk
        FOREIGN KEY (deposit_terms_version)
        REFERENCES rinovyx_buyer_deposit_terms(terms_version) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_finance_order_unique UNIQUE (tenant_id, order_id),
      CONSTRAINT rinovyx_order_finance_snapshot_tenant_id_unique UNIQUE (tenant_id, finance_snapshot_id),
      CONSTRAINT rinovyx_order_finance_currency CHECK (
        currency_code ~ '^[A-Z]{3}$' AND currency_minor_unit_exponent BETWEEN 0 AND 3
      ),
      CONSTRAINT rinovyx_order_finance_amounts CHECK (
        gross_total_minor_units > 0
        AND deposit_minor_units > 0
        AND seller_direct_balance_minor_units > 0
        AND gross_total_minor_units::numeric =
          deposit_minor_units::numeric + seller_direct_balance_minor_units::numeric
      ),
      CONSTRAINT rinovyx_order_finance_versions CHECK (
        seller_authorization_id <> ''
        AND seller_authorization_version <> ''
        AND commission_policy_version <> ''
        AND deposit_terms_version <> ''
        AND attribution_reference <> ''
        AND calculation_version <> ''
      )
    );

    CREATE TABLE rinovyx_order_finance_category_allocations (
      allocation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      category_id varchar(80) NOT NULL,
      commission_policy_version varchar(80) NOT NULL,
      commission_rate_bps integer NOT NULL,
      commission_basis_minor_units bigint NOT NULL,
      commission_minor_units bigint NOT NULL,
      currency_code varchar(3) NOT NULL,
      currency_minor_unit_exponent smallint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT rinovyx_order_finance_allocation_snapshot_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES rinovyx_order_finance_snapshots(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_finance_allocation_policy_fk
        FOREIGN KEY (commission_policy_version, category_id, commission_rate_bps)
        REFERENCES rinovyx_commission_policy_rates(policy_version, category_id, rate_bps) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_finance_allocation_category_unique
        UNIQUE (tenant_id, order_id, category_id),
      CONSTRAINT rinovyx_order_finance_allocation_amounts CHECK (
        commission_rate_bps BETWEEN 1 AND 10000
        AND commission_basis_minor_units > 0
        AND commission_minor_units > 0
        AND commission_minor_units::numeric =
          floor((commission_basis_minor_units::numeric * commission_rate_bps::numeric + 5000) / 10000)
      ),
      CONSTRAINT rinovyx_order_finance_allocation_currency CHECK (
        currency_code ~ '^[A-Z]{3}$' AND currency_minor_unit_exponent BETWEEN 0 AND 3
      ),
      CONSTRAINT rinovyx_order_finance_allocation_identity CHECK (
        category_id <> '' AND commission_policy_version <> ''
      )
    );

    CREATE FUNCTION validate_rinovyx_order_finance_category_allocation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    DECLARE
      snapshot_row record;
      rate_row record;
    BEGIN
      SELECT commission_policy_version, currency_code, currency_minor_unit_exponent,
             snapshotted_at, gross_total_minor_units
        INTO snapshot_row
        FROM rinovyx_order_finance_snapshots
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      IF NOT FOUND
         OR NEW.commission_policy_version <> snapshot_row.commission_policy_version
         OR NEW.currency_code <> snapshot_row.currency_code
         OR NEW.currency_minor_unit_exponent <> snapshot_row.currency_minor_unit_exponent
  THEN
        RAISE EXCEPTION 'Category allocation must match the immutable order finance snapshot';
      END IF;

      SELECT status, effective_from, effective_until
        INTO rate_row
        FROM rinovyx_commission_policy_rates
       WHERE policy_version = NEW.commission_policy_version
         AND category_id = NEW.category_id
         AND rate_bps = NEW.commission_rate_bps;
      IF NOT FOUND OR rate_row.status <> 'approved'
         OR rate_row.effective_from > snapshot_row.snapshotted_at
         OR (rate_row.effective_until IS NOT NULL AND rate_row.effective_until <= snapshot_row.snapshotted_at) THEN
        RAISE EXCEPTION 'Approved category rate must be effective at order snapshot time';
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER rinovyx_order_finance_category_allocation_validate
      BEFORE INSERT ON rinovyx_order_finance_category_allocations
      FOR EACH ROW EXECUTE FUNCTION validate_rinovyx_order_finance_category_allocation();

    CREATE FUNCTION reject_rinovyx_order_finance_category_allocation_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'Order finance category allocations are immutable';
    END;
    $function$;
    CREATE TRIGGER rinovyx_order_finance_category_allocations_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_order_finance_category_allocations
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_order_finance_category_allocation_mutation();

    CREATE FUNCTION validate_rinovyx_order_finance_allocation_totals()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    DECLARE
      target_tenant text;
      target_order uuid;
      snapshot_row record;
      allocation_totals record;
    BEGIN
      IF TG_TABLE_NAME = 'rinovyx_order_finance_snapshots' THEN
        target_tenant := NEW.tenant_id;
        target_order := NEW.order_id;
      ELSE
        target_tenant := NEW.tenant_id;
        target_order := NEW.order_id;
      END IF;
      SELECT gross_total_minor_units, deposit_minor_units
        INTO snapshot_row
        FROM rinovyx_order_finance_snapshots
       WHERE tenant_id = target_tenant AND order_id = target_order;
      IF NOT FOUND THEN RETURN NULL; END IF;
      SELECT count(*) AS allocation_count,
             COALESCE(sum(commission_minor_units::numeric), 0) AS commission_total
        INTO allocation_totals
        FROM rinovyx_order_finance_category_allocations
       WHERE tenant_id = target_tenant AND order_id = target_order;
      IF allocation_totals.allocation_count < 1
         OR allocation_totals.commission_total <> snapshot_row.deposit_minor_units::numeric THEN
        RAISE EXCEPTION 'Category allocations must sum exactly to the order deposit';
      END IF;
      RETURN NULL;
    END;
    $function$;
    CREATE CONSTRAINT TRIGGER rinovyx_order_finance_snapshot_allocations_consistency
      AFTER INSERT ON rinovyx_order_finance_snapshots
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION validate_rinovyx_order_finance_allocation_totals();
    CREATE CONSTRAINT TRIGGER rinovyx_order_finance_category_allocations_consistency
      AFTER INSERT ON rinovyx_order_finance_category_allocations
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION validate_rinovyx_order_finance_allocation_totals();

    CREATE FUNCTION validate_rinovyx_order_finance_snapshot()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    DECLARE
      order_row record;
      authorization_row record;
      terms_row record;
    BEGIN
      SELECT status, total_minor_units, currency_code, currency_minor_unit_exponent
        INTO order_row
        FROM orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       FOR UPDATE;
      IF NOT FOUND OR order_row.status <> 'confirmed' THEN
        RAISE EXCEPTION 'Finance snapshot requires a confirmed order';
      END IF;
      IF NEW.gross_total_minor_units::numeric <> order_row.total_minor_units::numeric
         OR NEW.currency_code <> order_row.currency_code
         OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'Finance snapshot must match confirmed order total and currency';
      END IF;

      SELECT status, signed_at, effective_from, effective_until, revoked_at
        INTO authorization_row
        FROM rinovyx_seller_commission_authorizations
       WHERE tenant_id = NEW.tenant_id
         AND seller_authorization_id = NEW.seller_authorization_id
         AND seller_authorization_version = NEW.seller_authorization_version;
      IF NOT FOUND OR authorization_row.status <> 'active'
         OR authorization_row.revoked_at IS NOT NULL
         OR authorization_row.signed_at > clock_timestamp()
         OR authorization_row.effective_from > clock_timestamp()
         OR (authorization_row.effective_until IS NOT NULL AND authorization_row.effective_until <= clock_timestamp()) THEN
        RAISE EXCEPTION 'Active seller commission authorization is required';
      END IF;

      SELECT status, effective_from, effective_until
        INTO terms_row
        FROM rinovyx_buyer_deposit_terms
       WHERE terms_version = NEW.deposit_terms_version;
      IF NOT FOUND OR terms_row.status <> 'approved'
         OR terms_row.effective_from > clock_timestamp()
         OR (terms_row.effective_until IS NOT NULL AND terms_row.effective_until <= clock_timestamp()) THEN
        RAISE EXCEPTION 'Approved effective buyer deposit terms are required';
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER rinovyx_order_finance_snapshot_validate
      BEFORE INSERT ON rinovyx_order_finance_snapshots
      FOR EACH ROW EXECUTE FUNCTION validate_rinovyx_order_finance_snapshot();

    CREATE FUNCTION reject_rinovyx_order_finance_snapshot_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX order finance snapshots are immutable';
    END;
    $function$;
    CREATE TRIGGER rinovyx_order_finance_snapshot_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_order_finance_snapshots
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_order_finance_snapshot_mutation();

    CREATE TABLE rinovyx_order_deposit_submissions (
      deposit_submission_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      amount_minor_units bigint NOT NULL,
      currency_code varchar(3) NOT NULL,
      payment_reference varchar(160),
      evidence_note varchar(500),
      submitted_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      idempotency_key varchar(200) NOT NULL,
      CONSTRAINT rinovyx_deposit_submission_order_fk
        FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_deposit_submission_amount CHECK (amount_minor_units > 0),
      CONSTRAINT rinovyx_deposit_submission_currency CHECK (currency_code ~ '^[A-Z]{3}$'),
      CONSTRAINT rinovyx_deposit_submission_idempotency UNIQUE (tenant_id, idempotency_key),
      CONSTRAINT rinovyx_deposit_submission_idempotency_nonempty CHECK (idempotency_key <> '')
    );

    CREATE FUNCTION validate_rinovyx_deposit_submission()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    DECLARE snapshot_row record;
    BEGIN
      SELECT deposit_minor_units, currency_code
        INTO snapshot_row
        FROM rinovyx_order_finance_snapshots
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      IF NOT FOUND
         OR NEW.amount_minor_units::numeric <> snapshot_row.deposit_minor_units::numeric
         OR NEW.currency_code <> snapshot_row.currency_code THEN
        RAISE EXCEPTION 'Deposit submission must exactly match the approved order deposit snapshot';
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER rinovyx_deposit_submission_validate
      BEFORE INSERT ON rinovyx_order_deposit_submissions
      FOR EACH ROW EXECUTE FUNCTION validate_rinovyx_deposit_submission();

    CREATE FUNCTION reject_rinovyx_deposit_submission_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX deposit submissions are immutable evidence';
    END;
    $function$;
    CREATE TRIGGER rinovyx_deposit_submissions_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_order_deposit_submissions
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_deposit_submission_mutation();

    CREATE TABLE rinovyx_order_finance_events (
      finance_event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      event_type text NOT NULL,
      amount_minor_units bigint NOT NULL,
      currency_code varchar(3) NOT NULL,
      actor_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
      evidence_reference varchar(200),
      idempotency_key varchar(200) NOT NULL,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_order_finance_event_order_fk
        FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_order_finance_event_idempotency UNIQUE (tenant_id, idempotency_key),
      CONSTRAINT rinovyx_order_finance_event_idempotency_nonempty CHECK (idempotency_key <> ''),
      CONSTRAINT rinovyx_order_finance_event_type CHECK (event_type IN (
        'deposit_obligation_created',
        'deposit_submission_recorded',
        'deposit_manually_verified',
        'deposit_manually_rejected',
        'seller_commission_setoff_recorded',
        'seller_direct_balance_reported_received',
        'financial_adjustment_recorded'
      )),
      CONSTRAINT rinovyx_order_finance_event_amount CHECK (amount_minor_units <> 0),
      CONSTRAINT rinovyx_order_finance_event_currency CHECK (currency_code ~ '^[A-Z]{3}$'),
      CONSTRAINT rinovyx_order_finance_event_metadata CHECK (jsonb_typeof(metadata) = 'object'),
      CONSTRAINT rinovyx_order_finance_event_verification_reference CHECK (
        event_type <> 'deposit_manually_verified'
        OR (evidence_reference IS NOT NULL AND evidence_reference <> '')
      ),
      CONSTRAINT rinovyx_order_finance_event_positive_amount CHECK (
        event_type NOT IN (
          'deposit_obligation_created','deposit_submission_recorded',
          'deposit_manually_verified','deposit_manually_rejected',
          'seller_commission_setoff_recorded','seller_direct_balance_reported_received'
        ) OR amount_minor_units > 0
      ),
      CONSTRAINT rinovyx_order_finance_event_actor CHECK (
        event_type NOT IN (
          'deposit_submission_recorded','deposit_manually_verified','deposit_manually_rejected',
          'seller_commission_setoff_recorded','seller_direct_balance_reported_received',
          'financial_adjustment_recorded'
        ) OR actor_user_id IS NOT NULL
      )
    );

    CREATE FUNCTION validate_rinovyx_order_finance_event()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    DECLARE
      snapshot_row record;
      authorization_row record;
      order_status text;
    BEGIN
      SELECT deposit_minor_units, seller_direct_balance_minor_units, currency_code,
             seller_authorization_id, seller_authorization_version, snapshotted_at
        INTO snapshot_row
        FROM rinovyx_order_finance_snapshots
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Finance event requires an approved immutable order finance snapshot';
      END IF;
      IF NEW.currency_code <> snapshot_row.currency_code THEN
        RAISE EXCEPTION 'Finance event currency must match the order snapshot';
      END IF;
      IF NEW.event_type IN (
        'deposit_obligation_created','deposit_submission_recorded',
        'deposit_manually_verified','deposit_manually_rejected',
        'seller_commission_setoff_recorded'
      ) AND NEW.amount_minor_units::numeric <> snapshot_row.deposit_minor_units::numeric THEN
        RAISE EXCEPTION 'Deposit finance event amount must match the order deposit';
      END IF;
      IF NEW.event_type = 'seller_direct_balance_reported_received' THEN
        IF NEW.amount_minor_units::numeric <> snapshot_row.seller_direct_balance_minor_units::numeric THEN
          RAISE EXCEPTION 'Seller direct balance report must match the order remainder';
        END IF;
        SELECT status INTO order_status FROM orders
         WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id;
        IF order_status <> 'fulfilled' THEN
          RAISE EXCEPTION 'Seller direct balance receipt can only be reported after fulfilment';
        END IF;
      END IF;
      IF NEW.event_type = 'seller_commission_setoff_recorded' THEN
        IF NOT EXISTS (
          SELECT 1 FROM rinovyx_order_finance_events e
           WHERE e.tenant_id = NEW.tenant_id AND e.order_id = NEW.order_id
             AND e.event_type = 'deposit_manually_verified'
        ) THEN
          RAISE EXCEPTION 'Commission setoff requires a manually verified deposit';
        END IF;
        SELECT status, signed_at, effective_from, effective_until, revoked_at INTO authorization_row
          FROM rinovyx_seller_commission_authorizations
         WHERE tenant_id = NEW.tenant_id
           AND seller_authorization_id = snapshot_row.seller_authorization_id
           AND seller_authorization_version = snapshot_row.seller_authorization_version;
        IF NOT FOUND
           OR authorization_row.signed_at > snapshot_row.snapshotted_at
           OR authorization_row.effective_from > snapshot_row.snapshotted_at
           OR (authorization_row.effective_until IS NOT NULL AND authorization_row.effective_until <= snapshot_row.snapshotted_at)
           OR (authorization_row.revoked_at IS NOT NULL AND authorization_row.revoked_at <= snapshot_row.snapshotted_at) THEN
          RAISE EXCEPTION 'Seller authorization must have been valid when the order snapshot was created';
        END IF;
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER rinovyx_order_finance_event_validate
      BEFORE INSERT ON rinovyx_order_finance_events
      FOR EACH ROW EXECUTE FUNCTION validate_rinovyx_order_finance_event();

    CREATE FUNCTION reject_rinovyx_order_finance_event_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX order finance events are append-only';
    END;
    $function$;
    CREATE TRIGGER rinovyx_order_finance_events_append_only
      BEFORE UPDATE OR DELETE ON rinovyx_order_finance_events
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_order_finance_event_mutation();

    DO $rls$
    DECLARE table_name text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY[
        'rinovyx_seller_commission_authorizations',
        'rinovyx_order_finance_snapshots',
        'rinovyx_order_finance_category_allocations',
        'rinovyx_order_deposit_submissions',
        'rinovyx_order_finance_events'
      ] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
        EXECUTE format(
          'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
          table_name || '_tenant_scope', table_name
        );
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC, infinyx_app', table_name);
      END LOOP;
    END;
    $rls$;

    ALTER TABLE rinovyx_commission_policy_rates ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_commission_policy_rates FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_commission_policy_platform_only
      ON rinovyx_commission_policy_rates USING (false) WITH CHECK (false);
    REVOKE ALL ON rinovyx_commission_policy_rates FROM PUBLIC, infinyx_app;

    ALTER TABLE rinovyx_buyer_deposit_terms ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_buyer_deposit_terms FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_buyer_deposit_terms_platform_only
      ON rinovyx_buyer_deposit_terms USING (false) WITH CHECK (false);
    REVOKE ALL ON rinovyx_buyer_deposit_terms FROM PUBLIC, infinyx_app;

    INSERT INTO public.platform_role_permissions (role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.deposit.read'),
      ('platform_finance_verifier', 'platform.finance.deposit.read'),
      ('platform_finance_verifier', 'platform.finance.deposit.verify'),
      ('platform_finance_reviewer', 'platform.finance.deposit.read'),
      ('platform_finance_reviewer', 'platform.finance.deposit.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid,
      p_permission text,
      p_reason_code text
    )
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read',
           'platform.finance.payment.read',
           'platform.finance.payment.verify',
           'platform.finance.payment.reject',
           'platform.finance.deposit.read',
           'platform.finance.deposit.verify',
           'platform.finance.deposit.reject',
           'platform.access.manage',
           'platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive', 'permission_missing', 'policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, reason_code, occurred_at)
      VALUES
        (gen_random_uuid(), 'authorization.denied', 'denied', gen_random_uuid(),
         p_actor_user_id, NULL, 'platform.authorization',
         p_permission, p_reason_code, clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_order_deposit_submissions(p_actor_user_id uuid)
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR public.platform_check_permission(p_actor_user_id, 'platform.finance.deposit.read') <> 'allowed' THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE = '42501';
      END IF;

      SELECT COALESCE(jsonb_agg(row_data ORDER BY submitted_at, deposit_submission_id), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'depositSubmissionId', s.deposit_submission_id,
            'tenantId', s.tenant_id,
            'orderId', s.order_id,
            'amountMinorUnits', s.amount_minor_units::text,
            'currencyCode', s.currency_code,
            'paymentReference', s.payment_reference,
            'evidenceNote', s.evidence_note,
            'submittedByUserId', s.submitted_by_user_id,
            'submittedAt', s.submitted_at
          ) AS row_data, s.submitted_at, s.deposit_submission_id
            FROM public.rinovyx_order_deposit_submissions s
           WHERE NOT EXISTS (
             SELECT 1 FROM public.rinovyx_order_finance_events e
              WHERE e.tenant_id = s.tenant_id
                AND e.order_id = s.order_id
                AND e.event_type IN ('deposit_manually_verified','deposit_manually_rejected')
                AND e.metadata->>'depositSubmissionId' = s.deposit_submission_id::text
           )
           ORDER BY s.submitted_at, s.deposit_submission_id
           LIMIT 500
        ) queue;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_verify_order_deposit(
      p_actor_user_id uuid,
      p_deposit_submission_id uuid,
      p_bank_transaction_reference text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      submission_row record;
      prior_event text;
      snapshot_data record;
      allocation_data jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR public.platform_check_permission(p_actor_user_id, 'platform.finance.deposit.verify') <> 'allowed' THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE = '42501';
      END IF;
      IF p_bank_transaction_reference IS NULL
         OR length(btrim(p_bank_transaction_reference)) < 1
         OR length(p_bank_transaction_reference) > 160
         OR p_bank_transaction_reference ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Invalid bank transaction reference' USING ERRCODE = '22023';
      END IF;

      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('rinovyx-order-deposit:' || p_deposit_submission_id::text, 0)
      );

      SELECT s.deposit_submission_id, s.tenant_id, s.order_id, s.amount_minor_units,
             s.currency_code, s.submitted_by_user_id, o.status
        INTO submission_row
        FROM public.rinovyx_order_deposit_submissions s
        JOIN public.orders o ON o.tenant_id = s.tenant_id AND o.order_id = s.order_id
       WHERE s.deposit_submission_id = p_deposit_submission_id
;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('kind', 'not_found');
      END IF;

      SELECT e.event_type INTO prior_event
        FROM public.rinovyx_order_finance_events e
       WHERE e.tenant_id = submission_row.tenant_id
         AND e.order_id = submission_row.order_id
         AND e.metadata->>'depositSubmissionId' = p_deposit_submission_id::text
         AND e.event_type IN ('deposit_manually_verified','deposit_manually_rejected')
       LIMIT 1;
      IF prior_event = 'deposit_manually_verified' THEN
        RETURN jsonb_build_object(
          'kind', 'already_verified',
          'orderId', submission_row.order_id,
          'commissionSetoffRecorded', EXISTS (
            SELECT 1 FROM public.rinovyx_order_finance_events e
             WHERE e.tenant_id = submission_row.tenant_id
               AND e.order_id = submission_row.order_id
               AND e.event_type = 'seller_commission_setoff_recorded'
          )
        );
      ELSIF prior_event = 'deposit_manually_rejected' THEN
        RETURN jsonb_build_object('kind', 'not_verifiable');
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.rinovyx_order_finance_events e
         WHERE e.tenant_id = submission_row.tenant_id
           AND e.order_id = submission_row.order_id
           AND e.event_type = 'deposit_manually_verified'
      ) THEN
        RETURN jsonb_build_object('kind', 'deposit_already_verified_for_order');
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.rinovyx_order_finance_events e
         WHERE e.event_type = 'deposit_manually_verified'
           AND e.evidence_reference = btrim(p_bank_transaction_reference)
      ) THEN
        RETURN jsonb_build_object('kind', 'duplicate_bank_reference');
      END IF;
      IF submission_row.submitted_by_user_id = p_actor_user_id
         OR submission_row.status <> 'confirmed' THEN
        RETURN jsonb_build_object('kind', 'not_verifiable');
      END IF;

      INSERT INTO public.rinovyx_order_finance_events
        (finance_event_id, tenant_id, order_id, event_type, amount_minor_units,
         currency_code, actor_user_id, evidence_reference, idempotency_key, metadata)
      VALUES
        (gen_random_uuid(), submission_row.tenant_id, submission_row.order_id,
         'deposit_manually_verified', submission_row.amount_minor_units,
         submission_row.currency_code, p_actor_user_id, btrim(p_bank_transaction_reference),
         'deposit-verified:' || p_deposit_submission_id::text,
         jsonb_build_object(
           'depositSubmissionId', p_deposit_submission_id::text,
           'verificationMethod', 'manual_bank_activity_review'
         ));

      SELECT seller_authorization_id, seller_authorization_version,
             commission_policy_version
        INTO STRICT snapshot_data
        FROM public.rinovyx_order_finance_snapshots
       WHERE tenant_id = submission_row.tenant_id AND order_id = submission_row.order_id;

      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'categoryId', category_id,
               'commissionRateBps', commission_rate_bps,
               'commissionBasisMinorUnits', commission_basis_minor_units::text,
               'commissionMinorUnits', commission_minor_units::text
             ) ORDER BY category_id), '[]'::jsonb)
        INTO allocation_data
        FROM public.rinovyx_order_finance_category_allocations
       WHERE tenant_id = submission_row.tenant_id AND order_id = submission_row.order_id;

      INSERT INTO public.rinovyx_order_finance_events
        (finance_event_id, tenant_id, order_id, event_type, amount_minor_units,
         currency_code, actor_user_id, evidence_reference, idempotency_key, metadata)
      VALUES
        (gen_random_uuid(), submission_row.tenant_id, submission_row.order_id,
         'seller_commission_setoff_recorded', submission_row.amount_minor_units,
         submission_row.currency_code, p_actor_user_id, NULL,
         'deposit-commission-setoff:' || p_deposit_submission_id::text,
         jsonb_build_object(
           'depositSubmissionId', p_deposit_submission_id::text,
           'sellerAuthorizationId', snapshot_data.seller_authorization_id,
           'sellerAuthorizationVersion', snapshot_data.seller_authorization_version,
           'commissionPolicyVersion', snapshot_data.commission_policy_version,
           'categoryAllocations', allocation_data
         ));

      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, occurred_at)
      VALUES
        (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
         p_actor_user_id, NULL, 'platform.finance.order_deposit_verification',
         p_deposit_submission_id::text, clock_timestamp()),
        (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
         p_actor_user_id, NULL, 'platform.finance.seller_commission_setoff',
         submission_row.order_id::text, clock_timestamp());

      RETURN jsonb_build_object(
        'kind', 'verified',
        'orderId', submission_row.order_id,
        'commissionSetoffRecorded', true
      );
    END;
    $function$;

    CREATE FUNCTION public.platform_reject_order_deposit(
      p_actor_user_id uuid,
      p_deposit_submission_id uuid,
      p_rejection_reason text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      submission_row record;
      prior_event text;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR public.platform_check_permission(p_actor_user_id, 'platform.finance.deposit.reject') <> 'allowed' THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE = '42501';
      END IF;
      IF p_rejection_reason IS NULL
         OR length(btrim(p_rejection_reason)) < 1
         OR length(p_rejection_reason) > 500
         OR p_rejection_reason ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Invalid deposit rejection reason' USING ERRCODE = '22023';
      END IF;

      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('rinovyx-order-deposit:' || p_deposit_submission_id::text, 0)
      );

      SELECT s.deposit_submission_id, s.tenant_id, s.order_id, s.amount_minor_units,
             s.currency_code, s.submitted_by_user_id
        INTO submission_row
        FROM public.rinovyx_order_deposit_submissions s
       WHERE s.deposit_submission_id = p_deposit_submission_id;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('kind', 'not_found');
      END IF;

      SELECT e.event_type INTO prior_event
        FROM public.rinovyx_order_finance_events e
       WHERE e.tenant_id = submission_row.tenant_id
         AND e.order_id = submission_row.order_id
         AND e.metadata->>'depositSubmissionId' = p_deposit_submission_id::text
         AND e.event_type IN ('deposit_manually_verified','deposit_manually_rejected')
       LIMIT 1;
      IF prior_event = 'deposit_manually_rejected' THEN
        RETURN jsonb_build_object('kind', 'already_rejected');
      ELSIF prior_event = 'deposit_manually_verified'
         OR submission_row.submitted_by_user_id = p_actor_user_id THEN
        RETURN jsonb_build_object('kind', 'not_rejectable');
      END IF;

      INSERT INTO public.rinovyx_order_finance_events
        (finance_event_id, tenant_id, order_id, event_type, amount_minor_units,
         currency_code, actor_user_id, evidence_reference, idempotency_key, metadata)
      VALUES
        (gen_random_uuid(), submission_row.tenant_id, submission_row.order_id,
         'deposit_manually_rejected', submission_row.amount_minor_units,
         submission_row.currency_code, p_actor_user_id, NULL,
         'deposit-rejected:' || p_deposit_submission_id::text,
         jsonb_build_object(
           'depositSubmissionId', p_deposit_submission_id::text,
           'reason', btrim(p_rejection_reason)
         ));

      INSERT INTO public.security_audit_events
        (event_id, event_type, outcome, correlation_id, actor_user_id, tenant_id,
         resource_type, resource_id, occurred_at)
      VALUES
        (gen_random_uuid(), 'privileged.action', 'succeeded', gen_random_uuid(),
         p_actor_user_id, NULL, 'platform.finance.order_deposit_rejection',
         p_deposit_submission_id::text, clock_timestamp());

      RETURN jsonb_build_object('kind', 'rejected');
    END;
    $function$;

    CREATE FUNCTION public.record_rinovyx_seller_direct_balance_received(
      p_tenant_id text,
      p_order_id uuid,
      p_actor_user_id uuid,
      p_idempotency_key text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      order_row record;
    BEGIN
      IF p_tenant_id IS NULL
         OR p_order_id IS NULL
         OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.tenant_id', true), '') IS DISTINCT FROM p_tenant_id
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id THEN
        RAISE EXCEPTION 'Invalid tenant seller balance report context' USING ERRCODE = '42501';
      END IF;
      IF p_idempotency_key IS NULL
         OR length(p_idempotency_key) < 8
         OR length(p_idempotency_key) > 200
         OR p_idempotency_key !~ '^[A-Za-z0-9._:-]+
      public.rinovyx_commission_policy_rates,
      public.rinovyx_buyer_deposit_terms TO infinyx_platform_finance_executor;
    GRANT SELECT (tenant_id, order_id, status) ON public.orders TO infinyx_platform_finance_executor;
    GRANT SELECT (tenant_id, user_id, role) ON public.tenant_memberships TO infinyx_platform_finance_executor;
    GRANT SELECT ON public.rinovyx_order_finance_snapshots,
      public.rinovyx_order_finance_category_allocations,
      public.rinovyx_order_deposit_submissions,
      public.rinovyx_order_finance_events TO infinyx_platform_finance_executor;
    GRANT INSERT ON public.rinovyx_order_finance_events TO infinyx_platform_finance_executor;
    GRANT INSERT (event_id, event_type, outcome, correlation_id, actor_user_id,
      tenant_id, resource_type, resource_id, reason_code, occurred_at)
      ON public.security_audit_events TO infinyx_platform_finance_executor;

    GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.guard_rinovyx_seller_authorization_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_commission_policy_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_buyer_terms_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.validate_rinovyx_order_finance_snapshot() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_order_finance_snapshot_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.validate_rinovyx_order_finance_category_allocation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_order_finance_category_allocation_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.validate_rinovyx_order_finance_allocation_totals() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.validate_rinovyx_deposit_submission() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_deposit_submission_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.validate_rinovyx_order_finance_event() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_order_finance_event_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_list_order_deposit_submissions(uuid) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.record_rinovyx_seller_direct_balance_received(text, uuid, uuid, text) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_verify_order_deposit(uuid, uuid, text) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_reject_order_deposit(uuid, uuid, text) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_record_authorization_denial(uuid, text, text) OWNER TO infinyx_platform_finance_executor;
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;

    REVOKE ALL ON FUNCTION public.guard_rinovyx_seller_authorization_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_commission_policy_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_buyer_terms_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_order_finance_snapshot() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_order_finance_snapshot_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_order_finance_category_allocation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_order_finance_category_allocation_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_order_finance_allocation_totals() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_deposit_submission() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_deposit_submission_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_order_finance_event() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_order_finance_event_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_list_order_deposit_submissions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.record_rinovyx_seller_direct_balance_received(text, uuid, uuid, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_verify_order_deposit(uuid, uuid, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_reject_order_deposit(uuid, uuid, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_record_authorization_denial(uuid, text, text) FROM PUBLIC;

    GRANT EXECUTE ON FUNCTION public.platform_list_order_deposit_submissions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.record_rinovyx_seller_direct_balance_received(text, uuid, uuid, text) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_order_deposit(uuid, uuid, text) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_order_deposit(uuid, uuid, text) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_record_authorization_denial(uuid, text, text) TO infinyx_app;

    CREATE UNIQUE INDEX rinovyx_commission_setoff_once_per_order
      ON rinovyx_order_finance_events(tenant_id, order_id)
      WHERE event_type = 'seller_commission_setoff_recorded';
    CREATE UNIQUE INDEX rinovyx_deposit_verified_once_per_order
      ON rinovyx_order_finance_events(tenant_id, order_id)
      WHERE event_type = 'deposit_manually_verified';
    CREATE UNIQUE INDEX rinovyx_deposit_verified_bank_reference_unique
      ON rinovyx_order_finance_events(evidence_reference)
      WHERE event_type = 'deposit_manually_verified' AND evidence_reference IS NOT NULL;
    CREATE INDEX rinovyx_order_finance_category_allocations_order_idx
      ON rinovyx_order_finance_category_allocations(tenant_id, order_id, category_id);
    CREATE INDEX rinovyx_order_finance_events_order_idx
      ON rinovyx_order_finance_events(tenant_id, order_id, occurred_at, finance_event_id);
    CREATE INDEX rinovyx_order_finance_events_submission_idx
      ON rinovyx_order_finance_events(tenant_id, order_id, (metadata->>'depositSubmissionId'));
    CREATE INDEX rinovyx_deposit_submissions_order_idx
      ON rinovyx_order_deposit_submissions(tenant_id, order_id, submitted_at);
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 041 is forward-only: rolling back would remove immutable order finance snapshots, deposit evidence and financial audit events. Use a separately reviewed forward corrective migration.'
  );
};
 THEN
        RAISE EXCEPTION 'Invalid seller balance report idempotency key' USING ERRCODE = '22023';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.tenant_memberships m
         WHERE m.tenant_id = p_tenant_id
           AND m.user_id = p_actor_user_id::text
           AND m.role IN ('owner','admin','manager','editor')
      ) OR NOT EXISTS (
        SELECT 1 FROM public.user_account_security s
         WHERE s.user_id = p_actor_user_id AND s.status = 'active'
      ) THEN
        RETURN jsonb_build_object('kind', 'not_authorized');
      END IF;

      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('rinovyx-seller-direct-balance:' || p_tenant_id || ':' || p_order_id::text, 0)
      );

      SELECT o.status, f.seller_direct_balance_minor_units, f.currency_code
        INTO order_row
        FROM public.orders o
        JOIN public.rinovyx_order_finance_snapshots f
          ON f.tenant_id = o.tenant_id AND f.order_id = o.order_id
       WHERE o.tenant_id = p_tenant_id AND o.order_id = p_order_id;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('kind', 'not_found');
      END IF;
      IF order_row.status <> 'fulfilled' THEN
        RETURN jsonb_build_object('kind', 'not_fulfilled');
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.rinovyx_order_finance_events e
         WHERE e.tenant_id = p_tenant_id AND e.order_id = p_order_id
           AND e.event_type = 'seller_direct_balance_reported_received'
      ) THEN
        RETURN jsonb_build_object('kind', 'already_reported');
      END IF;

      INSERT INTO public.rinovyx_order_finance_events
        (finance_event_id, tenant_id, order_id, event_type, amount_minor_units,
         currency_code, actor_user_id, evidence_reference, idempotency_key, metadata)
      VALUES
        (gen_random_uuid(), p_tenant_id, p_order_id, 'seller_direct_balance_reported_received',
         order_row.seller_direct_balance_minor_units, order_row.currency_code,
         p_actor_user_id, NULL, 'seller-direct-balance:' || p_idempotency_key,
         jsonb_build_object('receiptStatus', 'seller_reported', 'reportedBySeller', true));

      RETURN jsonb_build_object('kind', 'recorded', 'evidenceStatus', 'seller_reported');
    END;
    $function$;

    GRANT SELECT ON public.rinovyx_seller_commission_authorizations,
      public.rinovyx_commission_policy_rates,
      public.rinovyx_buyer_deposit_terms TO infinyx_platform_finance_executor;
    GRANT SELECT (tenant_id, order_id, status) ON public.orders TO infinyx_platform_finance_executor;
    GRANT SELECT ON public.rinovyx_order_finance_snapshots,
      public.rinovyx_order_finance_category_allocations,
      public.rinovyx_order_deposit_submissions,
      public.rinovyx_order_finance_events TO infinyx_platform_finance_executor;
    GRANT INSERT ON public.rinovyx_order_finance_events TO infinyx_platform_finance_executor;
    GRANT INSERT (event_id, event_type, outcome, correlation_id, actor_user_id,
      tenant_id, resource_type, resource_id, reason_code, occurred_at)
      ON public.security_audit_events TO infinyx_platform_finance_executor;

    GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.guard_rinovyx_seller_authorization_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_commission_policy_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_buyer_terms_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.validate_rinovyx_order_finance_snapshot() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_order_finance_snapshot_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.validate_rinovyx_order_finance_category_allocation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_order_finance_category_allocation_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.validate_rinovyx_order_finance_allocation_totals() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.validate_rinovyx_deposit_submission() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_deposit_submission_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.validate_rinovyx_order_finance_event() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.reject_rinovyx_order_finance_event_mutation() OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_list_order_deposit_submissions(uuid) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_verify_order_deposit(uuid, uuid, text) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_reject_order_deposit(uuid, uuid, text) OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_record_authorization_denial(uuid, text, text) OWNER TO infinyx_platform_finance_executor;
    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;

    REVOKE ALL ON FUNCTION public.guard_rinovyx_seller_authorization_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_commission_policy_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_buyer_terms_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_order_finance_snapshot() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_order_finance_snapshot_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_order_finance_category_allocation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_order_finance_category_allocation_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_order_finance_allocation_totals() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_deposit_submission() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_deposit_submission_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_order_finance_event() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_order_finance_event_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_list_order_deposit_submissions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_verify_order_deposit(uuid, uuid, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_reject_order_deposit(uuid, uuid, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_record_authorization_denial(uuid, text, text) FROM PUBLIC;

    GRANT EXECUTE ON FUNCTION public.platform_list_order_deposit_submissions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_order_deposit(uuid, uuid, text) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_order_deposit(uuid, uuid, text) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_record_authorization_denial(uuid, text, text) TO infinyx_app;

    CREATE UNIQUE INDEX rinovyx_commission_setoff_once_per_order
      ON rinovyx_order_finance_events(tenant_id, order_id)
      WHERE event_type = 'seller_commission_setoff_recorded';
    CREATE UNIQUE INDEX rinovyx_deposit_verified_once_per_order
      ON rinovyx_order_finance_events(tenant_id, order_id)
      WHERE event_type = 'deposit_manually_verified';
    CREATE UNIQUE INDEX rinovyx_deposit_verified_bank_reference_unique
      ON rinovyx_order_finance_events(evidence_reference)
      WHERE event_type = 'deposit_manually_verified' AND evidence_reference IS NOT NULL;
    CREATE INDEX rinovyx_order_finance_category_allocations_order_idx
      ON rinovyx_order_finance_category_allocations(tenant_id, order_id, category_id);
    CREATE INDEX rinovyx_order_finance_events_order_idx
      ON rinovyx_order_finance_events(tenant_id, order_id, occurred_at, finance_event_id);
    CREATE INDEX rinovyx_order_finance_events_submission_idx
      ON rinovyx_order_finance_events(tenant_id, order_id, (metadata->>'depositSubmissionId'));
    CREATE INDEX rinovyx_deposit_submissions_order_idx
      ON rinovyx_order_deposit_submissions(tenant_id, order_id, submitted_at);
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 041 is forward-only: rolling back would remove immutable order finance snapshots, deposit evidence and financial audit events. Use a separately reviewed forward corrective migration.'
  );
};
