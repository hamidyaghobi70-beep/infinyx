/*
 * RINOVYX Subscription Schema — REVIEW ARTIFACT ONLY
 *
 * Status: DRAFT — NOT APPROVED — NOT A MIGRATION
 * Do not execute this file. It is a schema review aid, not a node-pg-migrate
 * migration. No database roles, grants, RLS policies, or provider integrations
 * are changed by registering this document.
 *
 * Identity assumption verified against the current repository:
 * tenants.id is the store workspace ID. store_id is retained as an explicit
 * consistency field and must equal tenant_id until a separate Store entity
 * and verified membership mapping are designed.
 *
 * Open decisions remain: subscription cardinality, billing intervals,
 * currencies/prices, tax, proration, trials, grace periods, cancellation,
 * refunds, retention, and provider boundary.
 */

-- Platform catalog: immutable versions. These relations must be writable only
-- through a separately reviewed platform administration boundary.
CREATE TABLE rinovyx_entitlement_set_versions (
  entitlement_set_version_id text PRIMARY KEY,
  version_number integer NOT NULL CHECK (version_number > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (entitlement_set_version_id, version_number)
);

CREATE TABLE rinovyx_plan_versions (
  plan_version_id text PRIMARY KEY,
  plan_code text NOT NULL CHECK (plan_code IN ('basic', 'professional', 'pro', 'business')),
  version_number integer NOT NULL CHECK (version_number > 0),
  entitlement_set_version_id text NOT NULL
    REFERENCES rinovyx_entitlement_set_versions(entitlement_set_version_id)
    ON DELETE RESTRICT,
  publication_state text NOT NULL
    CHECK (publication_state IN ('draft', 'published', 'retired')),
  effective_from timestamptz,
  effective_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (effective_until IS NULL OR effective_from IS NULL OR effective_until > effective_from),
  UNIQUE (plan_code, version_number),
  UNIQUE (plan_version_id, plan_code)
);

CREATE TABLE rinovyx_price_versions (
  price_version_id text PRIMARY KEY,
  plan_version_id text NOT NULL
    REFERENCES rinovyx_plan_versions(plan_version_id) ON DELETE RESTRICT,
  market_code text NOT NULL,
  currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  currency_minor_unit_exponent smallint NOT NULL
    CHECK (currency_minor_unit_exponent BETWEEN 0 AND 3),
  amount_minor_units bigint NOT NULL CHECK (amount_minor_units >= 0),
  billing_interval text NOT NULL
    CHECK (billing_interval IN ('month', 'year', 'contract')),
  publication_state text NOT NULL
    CHECK (publication_state IN ('draft', 'published', 'retired')),
  effective_from timestamptz,
  effective_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (effective_until IS NULL OR effective_from IS NULL OR effective_until > effective_from),
  UNIQUE (price_version_id, plan_version_id)
);

CREATE TABLE rinovyx_entitlement_definitions (
  entitlement_key text PRIMARY KEY,
  value_kind text NOT NULL CHECK (value_kind IN ('boolean', 'integer', 'text')),
  unit text,
  description text NOT NULL
);

CREATE TABLE rinovyx_entitlement_grants (
  entitlement_set_version_id text NOT NULL
    REFERENCES rinovyx_entitlement_set_versions(entitlement_set_version_id)
    ON DELETE RESTRICT,
  entitlement_key text NOT NULL
    REFERENCES rinovyx_entitlement_definitions(entitlement_key) ON DELETE RESTRICT,
  boolean_value boolean,
  integer_value bigint,
  text_value text,
  PRIMARY KEY (entitlement_set_version_id, entitlement_key),
  CHECK (num_nonnulls(boolean_value, integer_value, text_value) = 1)
);

-- Tenant-owned relations. Composite tenant keys prevent cross-tenant references.
CREATE TABLE rinovyx_subscriptions (
  tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  subscription_id text NOT NULL,
  store_id text NOT NULL,
  plan_version_id text NOT NULL
    REFERENCES rinovyx_plan_versions(plan_version_id) ON DELETE RESTRICT,
  price_version_id text NOT NULL,
  status text NOT NULL CHECK (status IN (
    'pending_payment', 'active', 'past_due', 'cancel_scheduled',
    'cancelled', 'expired', 'suspended'
  )),
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, subscription_id),
  UNIQUE (tenant_id, subscription_id, store_id),
  CHECK (store_id = tenant_id),
  CHECK (
    (current_period_start IS NULL AND current_period_end IS NULL)
    OR
    (current_period_start IS NOT NULL AND current_period_end IS NOT NULL
      AND current_period_end > current_period_start)
  ),
  FOREIGN KEY (price_version_id, plan_version_id)
    REFERENCES rinovyx_price_versions(price_version_id, plan_version_id)
    ON DELETE RESTRICT
);

CREATE TABLE rinovyx_subscription_invoices (
  tenant_id text NOT NULL,
  invoice_id text NOT NULL,
  subscription_id text NOT NULL,
  invoice_number text NOT NULL,
  status text NOT NULL CHECK (status IN (
    'draft', 'issued', 'paid', 'void', 'uncollectible', 'refunded'
  )),
  plan_version_id text NOT NULL
    REFERENCES rinovyx_plan_versions(plan_version_id) ON DELETE RESTRICT,
  price_version_id text NOT NULL,
  currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  currency_minor_unit_exponent smallint NOT NULL
    CHECK (currency_minor_unit_exponent BETWEEN 0 AND 3),
  subtotal_minor_units bigint NOT NULL CHECK (subtotal_minor_units >= 0),
  tax_minor_units bigint NOT NULL CHECK (tax_minor_units >= 0),
  total_minor_units bigint NOT NULL CHECK (total_minor_units >= 0),
  tax_calculation_version text,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL CHECK (period_end > period_start),
  issued_at timestamptz,
  due_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, invoice_id),
  UNIQUE (tenant_id, invoice_number),
  FOREIGN KEY (tenant_id, subscription_id)
    REFERENCES rinovyx_subscriptions(tenant_id, subscription_id)
    ON DELETE RESTRICT,
  FOREIGN KEY (price_version_id, plan_version_id)
    REFERENCES rinovyx_price_versions(price_version_id, plan_version_id)
    ON DELETE RESTRICT,
  CHECK (total_minor_units = subtotal_minor_units + tax_minor_units),
  CHECK (status <> 'paid' OR paid_at IS NOT NULL)
);

CREATE TABLE rinovyx_subscription_payment_events (
  tenant_id text NOT NULL,
  payment_event_id uuid NOT NULL,
  invoice_id text NOT NULL,
  provider_namespace text NOT NULL,
  provider_account_ref text NOT NULL,
  provider_event_id text NOT NULL,
  idempotency_key text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'payment_succeeded', 'payment_failed', 'payment_reversed', 'payment_refunded'
  )),
  verification_state text NOT NULL CHECK (verification_state IN (
    'received', 'verified', 'rejected', 'reversed', 'unknown_outcome'
  )),
  -- Canonical digest of immutable provider identity and normalized payload.
  -- This detects identity reuse with changed content; it is not signature verification.
  payload_fingerprint varchar(64) NOT NULL
    CHECK (payload_fingerprint ~ '^[0-9a-f]{64}$'),
  amount_minor_units bigint CHECK (amount_minor_units IS NULL OR amount_minor_units >= 0),
  currency_code varchar(3) CHECK (currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'),
  currency_minor_unit_exponent smallint
    CHECK (currency_minor_unit_exponent IS NULL OR currency_minor_unit_exponent BETWEEN 0 AND 3),
  provider_occurred_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  verified_at timestamptz,
  CHECK (
    (verification_state = 'verified' AND verified_at IS NOT NULL)
    OR verification_state <> 'verified'
  ),
  PRIMARY KEY (tenant_id, payment_event_id),
  UNIQUE (provider_namespace, provider_account_ref, provider_event_id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES rinovyx_subscription_invoices(tenant_id, invoice_id)
    ON DELETE RESTRICT
);

CREATE TABLE rinovyx_subscription_audit_events (
  tenant_id text NOT NULL,
  event_id uuid NOT NULL,
  subscription_id text NOT NULL,
  actor_id text NOT NULL,
  actor_type text NOT NULL,
  action text NOT NULL,
  previous_version integer NOT NULL CHECK (previous_version >= 0),
  resulting_version integer NOT NULL CHECK (resulting_version >= previous_version),
  occurred_at timestamptz NOT NULL,
  correlation_id text NOT NULL,
  PRIMARY KEY (tenant_id, event_id),
  FOREIGN KEY (tenant_id, subscription_id)
    REFERENCES rinovyx_subscriptions(tenant_id, subscription_id)
    ON DELETE RESTRICT
);

-- Candidate indexes; validate against real query plans before migration.
CREATE INDEX rinovyx_subscriptions_tenant_status_period_idx
  ON rinovyx_subscriptions (tenant_id, status, current_period_end);
CREATE INDEX rinovyx_subscription_invoices_tenant_subscription_issued_idx
  ON rinovyx_subscription_invoices (tenant_id, subscription_id, issued_at DESC);
CREATE INDEX rinovyx_subscription_payment_events_tenant_invoice_received_idx
  ON rinovyx_subscription_payment_events (tenant_id, invoice_id, received_at DESC);
CREATE INDEX rinovyx_subscription_audit_events_tenant_subscription_time_idx
  ON rinovyx_subscription_audit_events (tenant_id, subscription_id, occurred_at DESC);

-- Proposed tenant isolation policies. Apply only after reviewing the exact
-- application role and existing migration conventions; not executable here.
ALTER TABLE rinovyx_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscriptions_tenant_scope ON rinovyx_subscriptions
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE rinovyx_subscription_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscription_invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscription_invoices_tenant_scope ON rinovyx_subscription_invoices
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE rinovyx_subscription_payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscription_payment_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscription_payment_events_tenant_scope ON rinovyx_subscription_payment_events
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE rinovyx_subscription_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscription_audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscription_audit_events_tenant_scope ON rinovyx_subscription_audit_events
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

/*
 * Deliberately absent:
 * - grants/revokes, role creation or SECURITY DEFINER routines;
 * - append-only enforcement triggers and audit partitioning;
 * - one-active-subscription uniqueness (cardinality decision is open);
 * - automatic activation from payment event insertion;
 * - any commission-ledger coupling;
 * - migration registration or execution.
 *
 * Review blockers: align identifier lengths/UUID conventions with final domain
 * IDs; settle catalog admin access, invoice arithmetic/tax model, refunds,
 * subscription cardinality, and actual RLS/application role semantics.
 */
),
  amount_minor_units bigint CHECK (amount_minor_units IS NULL OR amount_minor_units >= 0),
  currency_code varchar(3) CHECK (currency_code IS NULL OR currency_code ~ '^[A-Z]{3}
  PRIMARY KEY (tenant_id, payment_event_id),
  UNIQUE (provider_namespace, provider_account_ref, provider_event_id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES rinovyx_subscription_invoices(tenant_id, invoice_id)
    ON DELETE RESTRICT
);

CREATE TABLE rinovyx_subscription_audit_events (
  tenant_id text NOT NULL,
  event_id uuid NOT NULL,
  subscription_id text NOT NULL,
  actor_id text NOT NULL,
  actor_type text NOT NULL,
  action text NOT NULL,
  previous_version integer NOT NULL CHECK (previous_version >= 0),
  resulting_version integer NOT NULL CHECK (resulting_version >= previous_version),
  occurred_at timestamptz NOT NULL,
  correlation_id text NOT NULL,
  PRIMARY KEY (tenant_id, event_id),
  FOREIGN KEY (tenant_id, subscription_id)
    REFERENCES rinovyx_subscriptions(tenant_id, subscription_id)
    ON DELETE RESTRICT
);

-- Candidate indexes; validate against real query plans before migration.
CREATE INDEX rinovyx_subscriptions_tenant_status_period_idx
  ON rinovyx_subscriptions (tenant_id, status, current_period_end);
CREATE INDEX rinovyx_subscription_invoices_tenant_subscription_issued_idx
  ON rinovyx_subscription_invoices (tenant_id, subscription_id, issued_at DESC);
CREATE INDEX rinovyx_subscription_payment_events_tenant_invoice_received_idx
  ON rinovyx_subscription_payment_events (tenant_id, invoice_id, received_at DESC);
CREATE INDEX rinovyx_subscription_audit_events_tenant_subscription_time_idx
  ON rinovyx_subscription_audit_events (tenant_id, subscription_id, occurred_at DESC);

-- Proposed tenant isolation policies. Apply only after reviewing the exact
-- application role and existing migration conventions; not executable here.
ALTER TABLE rinovyx_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscriptions_tenant_scope ON rinovyx_subscriptions
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE rinovyx_subscription_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscription_invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscription_invoices_tenant_scope ON rinovyx_subscription_invoices
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE rinovyx_subscription_payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscription_payment_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscription_payment_events_tenant_scope ON rinovyx_subscription_payment_events
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE rinovyx_subscription_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscription_audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscription_audit_events_tenant_scope ON rinovyx_subscription_audit_events
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

/*
 * Deliberately absent:
 * - grants/revokes, role creation or SECURITY DEFINER routines;
 * - append-only enforcement triggers and audit partitioning;
 * - one-active-subscription uniqueness (cardinality decision is open);
 * - automatic activation from payment event insertion;
 * - any commission-ledger coupling;
 * - migration registration or execution.
 *
 * Review blockers: align identifier lengths/UUID conventions with final domain
 * IDs; settle catalog admin access, invoice arithmetic/tax model, refunds,
 * subscription cardinality, and actual RLS/application role semantics.
 */
),
  currency_minor_unit_exponent smallint
    CHECK (currency_minor_unit_exponent IS NULL OR currency_minor_unit_exponent BETWEEN 0 AND 3),
  provider_occurred_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  verified_at timestamptz,
  CHECK (
    (verification_state = 'verified' AND verified_at IS NOT NULL)
    OR verification_state <> 'verified'
  ),
  PRIMARY KEY (tenant_id, payment_event_id),
  UNIQUE (provider_namespace, provider_account_ref, provider_event_id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES rinovyx_subscription_invoices(tenant_id, invoice_id)
    ON DELETE RESTRICT
);

CREATE TABLE rinovyx_subscription_audit_events (
  tenant_id text NOT NULL,
  event_id uuid NOT NULL,
  subscription_id text NOT NULL,
  actor_id text NOT NULL,
  actor_type text NOT NULL,
  action text NOT NULL,
  previous_version integer NOT NULL CHECK (previous_version >= 0),
  resulting_version integer NOT NULL CHECK (resulting_version >= previous_version),
  occurred_at timestamptz NOT NULL,
  correlation_id text NOT NULL,
  PRIMARY KEY (tenant_id, event_id),
  FOREIGN KEY (tenant_id, subscription_id)
    REFERENCES rinovyx_subscriptions(tenant_id, subscription_id)
    ON DELETE RESTRICT
);

-- Candidate indexes; validate against real query plans before migration.
CREATE INDEX rinovyx_subscriptions_tenant_status_period_idx
  ON rinovyx_subscriptions (tenant_id, status, current_period_end);
CREATE INDEX rinovyx_subscription_invoices_tenant_subscription_issued_idx
  ON rinovyx_subscription_invoices (tenant_id, subscription_id, issued_at DESC);
CREATE INDEX rinovyx_subscription_payment_events_tenant_invoice_received_idx
  ON rinovyx_subscription_payment_events (tenant_id, invoice_id, received_at DESC);
CREATE INDEX rinovyx_subscription_audit_events_tenant_subscription_time_idx
  ON rinovyx_subscription_audit_events (tenant_id, subscription_id, occurred_at DESC);

-- Proposed tenant isolation policies. Apply only after reviewing the exact
-- application role and existing migration conventions; not executable here.
ALTER TABLE rinovyx_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscriptions_tenant_scope ON rinovyx_subscriptions
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE rinovyx_subscription_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscription_invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscription_invoices_tenant_scope ON rinovyx_subscription_invoices
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE rinovyx_subscription_payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscription_payment_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscription_payment_events_tenant_scope ON rinovyx_subscription_payment_events
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE rinovyx_subscription_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE rinovyx_subscription_audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rinovyx_subscription_audit_events_tenant_scope ON rinovyx_subscription_audit_events
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

/*
 * Deliberately absent:
 * - grants/revokes, role creation or SECURITY DEFINER routines;
 * - append-only enforcement triggers and audit partitioning;
 * - one-active-subscription uniqueness (cardinality decision is open);
 * - automatic activation from payment event insertion;
 * - any commission-ledger coupling;
 * - migration registration or execution.
 *
 * Review blockers: align identifier lengths/UUID conventions with final domain
 * IDs; settle catalog admin access, invoice arithmetic/tax model, refunds,
 * subscription cardinality, and actual RLS/application role semantics.
 */
