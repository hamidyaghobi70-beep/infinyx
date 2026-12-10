exports.shorthands = undefined;

/**
 * Subscription billing persistence foundation.
 *
 * Forward-only: financial snapshots and payment evidence are durable records.
 * This migration is code only; it is never applied by application startup.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_subscriptions (
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      subscription_id text NOT NULL,
      store_id text NOT NULL,
      plan_version_id text NOT NULL,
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
      CONSTRAINT rinovyx_subscriptions_period_pair
        CHECK ((current_period_start IS NULL) = (current_period_end IS NULL)),
      CONSTRAINT rinovyx_subscriptions_period_order
        CHECK (current_period_end IS NULL OR current_period_end > current_period_start),
      CONSTRAINT rinovyx_subscriptions_id_shape
        CHECK (char_length(subscription_id) BETWEEN 1 AND 256),
      CONSTRAINT rinovyx_subscriptions_store_id_shape
        CHECK (char_length(store_id) BETWEEN 1 AND 256)
    );

    CREATE TABLE public.rinovyx_subscription_invoices (
      tenant_id text NOT NULL,
      invoice_id text NOT NULL,
      subscription_id text NOT NULL,
      status text NOT NULL CHECK (status IN (
        'draft', 'issued', 'paid', 'void', 'uncollectible', 'refunded'
      )),
      total_minor_units bigint NOT NULL CHECK (total_minor_units > 0),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      currency_minor_unit_exponent smallint NOT NULL CHECK (currency_minor_unit_exponent BETWEEN 0 AND 3),
      period_start timestamptz NOT NULL,
      period_end timestamptz NOT NULL,
      invoice_snapshot jsonb NOT NULL,
      issued_at timestamptz,
      paid_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (tenant_id, invoice_id),
      FOREIGN KEY (tenant_id, subscription_id)
        REFERENCES public.rinovyx_subscriptions(tenant_id, subscription_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_subscription_invoice_period_order CHECK (period_end > period_start),
      CONSTRAINT rinovyx_subscription_invoice_issue_state
        CHECK ((status = 'draft' AND issued_at IS NULL) OR (status <> 'draft' AND issued_at IS NOT NULL)),
      CONSTRAINT rinovyx_subscription_invoice_paid_state
        CHECK ((status = 'paid') = (paid_at IS NOT NULL)),
      CONSTRAINT rinovyx_subscription_invoice_id_shape
        CHECK (char_length(invoice_id) BETWEEN 1 AND 256)
    );

    CREATE TABLE public.rinovyx_subscription_payment_attempts (
      tenant_id text NOT NULL,
      attempt_id uuid NOT NULL,
      invoice_id text NOT NULL,
      provider_namespace text NOT NULL CHECK (provider_namespace = 'zarinpal'),
      provider_account_ref text NOT NULL,
      idempotency_key text NOT NULL,
      authority text,
      amount_rial bigint NOT NULL CHECK (amount_rial > 0),
      currency_code varchar(3) NOT NULL DEFAULT 'IRR' CHECK (currency_code = 'IRR'),
      currency_minor_unit_exponent smallint NOT NULL DEFAULT 0 CHECK (currency_minor_unit_exponent = 0),
      state text NOT NULL DEFAULT 'creating' CHECK (state IN (
        'creating', 'pending', 'verified', 'rejected', 'unknown_outcome', 'review_required'
      )),
      redirect_url text,
      expires_at timestamptz,
      provider_reference_id text,
      verified_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (tenant_id, attempt_id),
      FOREIGN KEY (tenant_id, invoice_id)
        REFERENCES public.rinovyx_subscription_invoices(tenant_id, invoice_id) ON DELETE RESTRICT,
      UNIQUE (tenant_id, idempotency_key),
      CONSTRAINT rinovyx_subscription_attempt_authority_shape
        CHECK (authority IS NULL OR authority ~ '^[A-Za-z0-9_-]{8,64}$'),
      CONSTRAINT rinovyx_subscription_attempt_redirect_https
        CHECK (redirect_url IS NULL OR redirect_url ~ '^https://'),
      CONSTRAINT rinovyx_subscription_attempt_verified_state
        CHECK ((state = 'verified') = (verified_at IS NOT NULL AND provider_reference_id IS NOT NULL)),
      CONSTRAINT rinovyx_subscription_attempt_idempotency_shape
        CHECK (char_length(idempotency_key) BETWEEN 1 AND 256)
    );
    CREATE UNIQUE INDEX rinovyx_subscription_attempt_authority_unique
      ON public.rinovyx_subscription_payment_attempts(provider_account_ref, authority)
      WHERE authority IS NOT NULL;

    CREATE TABLE public.rinovyx_subscription_payment_events (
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
        'received', 'verified', 'rejected', 'review_required', 'reversed', 'unknown_outcome'
      )),
      payload_fingerprint char(64) NOT NULL CHECK (payload_fingerprint ~ '^[0-9a-f]{64}$'),
      amount_minor_units bigint NOT NULL CHECK (amount_minor_units >= 0),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      currency_minor_unit_exponent smallint NOT NULL CHECK (currency_minor_unit_exponent BETWEEN 0 AND 3),
      provider_occurred_at timestamptz NOT NULL,
      verified_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (tenant_id, payment_event_id),
      FOREIGN KEY (tenant_id, invoice_id)
        REFERENCES public.rinovyx_subscription_invoices(tenant_id, invoice_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_subscription_payment_provider_event_unique
        UNIQUE (provider_namespace, provider_account_ref, provider_event_id),
      CONSTRAINT rinovyx_subscription_payment_idempotency_unique
        UNIQUE (tenant_id, idempotency_key)
    );

    CREATE TABLE public.rinovyx_subscription_audit_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      subscription_id text NOT NULL,
      actor_id text NOT NULL,
      actor_type text NOT NULL CHECK (actor_type IN ('store_user', 'platform_operator', 'system')),
      action text NOT NULL,
      previous_version integer NOT NULL CHECK (previous_version >= 0),
      resulting_version integer NOT NULL CHECK (resulting_version = previous_version + 1),
      occurred_at timestamptz NOT NULL,
      correlation_id text NOT NULL,
      FOREIGN KEY (tenant_id, subscription_id)
        REFERENCES public.rinovyx_subscriptions(tenant_id, subscription_id) ON DELETE RESTRICT
    );

    CREATE FUNCTION public.prevent_rinovyx_subscription_financial_history_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'Subscription financial history is append-only'
        USING ERRCODE = '55000';
    END;
    $function$;

    CREATE TRIGGER rinovyx_subscription_audit_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_subscription_audit_events
      FOR EACH ROW EXECUTE FUNCTION public.prevent_rinovyx_subscription_financial_history_mutation();

    CREATE FUNCTION public.guard_rinovyx_subscription_invoice_snapshot()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF (OLD.tenant_id, OLD.invoice_id, OLD.subscription_id, OLD.total_minor_units,
          OLD.currency_code, OLD.currency_minor_unit_exponent, OLD.period_start,
          OLD.period_end, OLD.invoice_snapshot)
         IS DISTINCT FROM
         (NEW.tenant_id, NEW.invoice_id, NEW.subscription_id, NEW.total_minor_units,
          NEW.currency_code, NEW.currency_minor_unit_exponent, NEW.period_start,
          NEW.period_end, NEW.invoice_snapshot) THEN
        RAISE EXCEPTION 'Subscription invoice snapshots are immutable'
          USING ERRCODE = '55000';
      END IF;
      IF OLD.status = 'draft' AND NEW.status = 'issued' THEN
        IF OLD.issued_at IS NOT NULL OR NEW.issued_at IS NULL THEN
          RAISE EXCEPTION 'Invoice issuance timestamp must be set exactly once'
            USING ERRCODE = '23514';
        END IF;
      ELSIF OLD.issued_at IS DISTINCT FROM NEW.issued_at THEN
        RAISE EXCEPTION 'Issued invoice timestamp is immutable'
          USING ERRCODE = '55000';
      END IF;
      IF OLD.status <> NEW.status AND NOT (
        (OLD.status = 'draft' AND NEW.status = 'issued') OR
        (OLD.status = 'issued' AND NEW.status IN ('paid', 'void', 'uncollectible')) OR
        (OLD.status = 'paid' AND NEW.status = 'refunded')
      ) THEN
        RAISE EXCEPTION 'Invalid subscription invoice status transition'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_subscription_invoice_snapshot_guard
      BEFORE UPDATE ON public.rinovyx_subscription_invoices
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_subscription_invoice_snapshot();

    CREATE FUNCTION public.guard_rinovyx_subscription_payment_attempt()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF (OLD.tenant_id, OLD.attempt_id, OLD.invoice_id, OLD.provider_namespace,
          OLD.provider_account_ref, OLD.idempotency_key, OLD.amount_rial,
          OLD.currency_code, OLD.currency_minor_unit_exponent)
         IS DISTINCT FROM
         (NEW.tenant_id, NEW.attempt_id, NEW.invoice_id, NEW.provider_namespace,
          NEW.provider_account_ref, NEW.idempotency_key, NEW.amount_rial,
          NEW.currency_code, NEW.currency_minor_unit_exponent) THEN
        RAISE EXCEPTION 'Subscription payment attempt identity and amount are immutable'
          USING ERRCODE = '55000';
      END IF;
      IF OLD.authority IS NOT NULL AND OLD.authority IS DISTINCT FROM NEW.authority THEN
        RAISE EXCEPTION 'Subscription payment authority cannot be replaced'
          USING ERRCODE = '55000';
      END IF;
      IF OLD.state <> NEW.state AND NOT (
        (OLD.state = 'creating' AND NEW.state IN ('pending', 'unknown_outcome')) OR
        (OLD.state = 'pending' AND NEW.state IN ('verified', 'rejected', 'unknown_outcome', 'review_required')) OR
        (OLD.state = 'unknown_outcome' AND NEW.state = 'review_required')
      ) THEN
        RAISE EXCEPTION 'Invalid subscription payment attempt state transition'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_subscription_payment_attempt_guard
      BEFORE UPDATE ON public.rinovyx_subscription_payment_attempts
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_subscription_payment_attempt();

    CREATE FUNCTION public.guard_rinovyx_subscription_payment_event()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF (OLD.tenant_id, OLD.payment_event_id, OLD.invoice_id, OLD.provider_namespace,
          OLD.provider_account_ref, OLD.provider_event_id, OLD.idempotency_key,
          OLD.event_type, OLD.payload_fingerprint, OLD.amount_minor_units,
          OLD.currency_code, OLD.currency_minor_unit_exponent, OLD.provider_occurred_at)
         IS DISTINCT FROM
         (NEW.tenant_id, NEW.payment_event_id, NEW.invoice_id, NEW.provider_namespace,
          NEW.provider_account_ref, NEW.provider_event_id, NEW.idempotency_key,
          NEW.event_type, NEW.payload_fingerprint, NEW.amount_minor_units,
          NEW.currency_code, NEW.currency_minor_unit_exponent, NEW.provider_occurred_at) THEN
        RAISE EXCEPTION 'Subscription payment event identity and payload are immutable'
          USING ERRCODE = '55000';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_subscription_payment_event_guard
      BEFORE UPDATE ON public.rinovyx_subscription_payment_events
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_subscription_payment_event();

    DO $rls$
    DECLARE table_name text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY[
        'rinovyx_subscriptions',
        'rinovyx_subscription_invoices',
        'rinovyx_subscription_payment_attempts',
        'rinovyx_subscription_payment_events',
        'rinovyx_subscription_audit_events'
      ] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
        EXECUTE format(
          'CREATE POLICY %I ON public.%I USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
          table_name || '_tenant_scope', table_name
        );
      END LOOP;
    END;
    $rls$;

    CREATE INDEX rinovyx_subscription_invoice_lookup_idx
      ON public.rinovyx_subscription_invoices(tenant_id, subscription_id, created_at DESC);
    CREATE INDEX rinovyx_subscription_payment_attempt_invoice_idx
      ON public.rinovyx_subscription_payment_attempts(tenant_id, invoice_id, created_at DESC);
    CREATE INDEX rinovyx_subscription_payment_event_invoice_idx
      ON public.rinovyx_subscription_payment_events(tenant_id, invoice_id, created_at DESC);

    GRANT SELECT, INSERT ON public.rinovyx_subscriptions TO infinyx_app;
    GRANT UPDATE (status, current_period_start, current_period_end,
                  cancel_at_period_end, version, updated_at)
      ON public.rinovyx_subscriptions TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_subscription_invoices TO infinyx_app;
    GRANT UPDATE (status, issued_at, paid_at)
      ON public.rinovyx_subscription_invoices TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_subscription_payment_attempts TO infinyx_app;
    GRANT UPDATE (authority, state, redirect_url, expires_at, provider_reference_id, verified_at, updated_at)
      ON public.rinovyx_subscription_payment_attempts TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_subscription_payment_events TO infinyx_app;
    GRANT UPDATE (verification_state, verified_at)
      ON public.rinovyx_subscription_payment_events TO infinyx_app;
    GRANT SELECT, INSERT ON public.rinovyx_subscription_audit_events TO infinyx_app;

    REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON
      public.rinovyx_subscriptions,
      public.rinovyx_subscription_invoices,
      public.rinovyx_subscription_payment_attempts,
      public.rinovyx_subscription_payment_events,
      public.rinovyx_subscription_audit_events FROM infinyx_app;
    REVOKE ALL ON FUNCTION public.prevent_rinovyx_subscription_financial_history_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.guard_rinovyx_subscription_invoice_snapshot() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.guard_rinovyx_subscription_payment_event() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.guard_rinovyx_subscription_payment_attempt() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 047 is forward-only: rolling back would erase subscription invoices, payment evidence and audit history.'
  );
};
