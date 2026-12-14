exports.shorthands = undefined;

/**
 * Durable, fail-closed provider spend control for the centrally operated AI agent.
 * Policy is seeded disabled; no provider or numeric budget is selected by this migration.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_ai_provider_budget_policy (
      policy_id smallint PRIMARY KEY CHECK (policy_id = 1),
      enabled boolean NOT NULL DEFAULT false,
      provider_id text,
      model_id text,
      pricing_version text,
      currency_code varchar(3),
      input_price_minor_units_per_million bigint,
      output_price_minor_units_per_million bigint,
      maximum_input_tokens bigint,
      maximum_output_tokens bigint,
      maximum_active_reservations_per_tenant integer,
      daily_budget_minor_units bigint,
      monthly_budget_minor_units bigint,
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_ai_budget_policy_currency CHECK (
        currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'
      ),
      CONSTRAINT rinovyx_ai_budget_policy_nonnegative CHECK (
        (input_price_minor_units_per_million IS NULL OR input_price_minor_units_per_million >= 0) AND
        (output_price_minor_units_per_million IS NULL OR output_price_minor_units_per_million >= 0) AND
        (maximum_input_tokens IS NULL OR maximum_input_tokens > 0) AND
        (maximum_output_tokens IS NULL OR maximum_output_tokens > 0) AND
        (maximum_active_reservations_per_tenant IS NULL OR maximum_active_reservations_per_tenant > 0) AND
        (daily_budget_minor_units IS NULL OR daily_budget_minor_units > 0) AND
        (monthly_budget_minor_units IS NULL OR monthly_budget_minor_units > 0)
      ),
      CONSTRAINT rinovyx_ai_budget_policy_enabled_complete CHECK (
        NOT enabled OR (
          provider_id IS NOT NULL AND length(trim(provider_id)) BETWEEN 1 AND 100 AND
          model_id IS NOT NULL AND length(trim(model_id)) BETWEEN 1 AND 160 AND
          pricing_version IS NOT NULL AND length(trim(pricing_version)) BETWEEN 1 AND 100 AND
          currency_code IS NOT NULL AND
          input_price_minor_units_per_million IS NOT NULL AND
          output_price_minor_units_per_million IS NOT NULL AND
          maximum_input_tokens IS NOT NULL AND
          maximum_output_tokens IS NOT NULL AND
          maximum_active_reservations_per_tenant IS NOT NULL AND
          daily_budget_minor_units IS NOT NULL AND
          monthly_budget_minor_units IS NOT NULL
        )
      )
    );
    INSERT INTO public.rinovyx_ai_provider_budget_policy(policy_id, enabled)
    VALUES (1, false);

    CREATE TABLE public.rinovyx_ai_provider_usage_reservations (
      reservation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      operation_class varchar(80) NOT NULL,
      idempotency_key varchar(200) NOT NULL,
      request_fingerprint varchar(64) NOT NULL,
      provider_id varchar(100) NOT NULL,
      model_id varchar(160) NOT NULL,
      pricing_version varchar(100) NOT NULL,
      currency_code varchar(3) NOT NULL,
      input_price_minor_units_per_million bigint NOT NULL,
      output_price_minor_units_per_million bigint NOT NULL,
      maximum_input_tokens bigint NOT NULL,
      maximum_output_tokens bigint NOT NULL,
      reserved_maximum_minor_units bigint NOT NULL,
      actual_input_tokens bigint,
      actual_output_tokens bigint,
      actual_cost_minor_units bigint,
      state varchar(32) NOT NULL DEFAULT 'RESERVED',
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_ai_reservation_tenant_id_unique UNIQUE (tenant_id, reservation_id),
      CONSTRAINT rinovyx_ai_reservation_idempotency_unique UNIQUE (tenant_id, operation_class, idempotency_key),
      CONSTRAINT rinovyx_ai_reservation_fingerprint CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
      CONSTRAINT rinovyx_ai_reservation_currency CHECK (currency_code ~ '^[A-Z]{3}$'),
      CONSTRAINT rinovyx_ai_reservation_amounts CHECK (
        input_price_minor_units_per_million >= 0 AND
        output_price_minor_units_per_million >= 0 AND
        maximum_input_tokens > 0 AND maximum_output_tokens > 0 AND
        reserved_maximum_minor_units >= 0 AND
        (actual_input_tokens IS NULL OR actual_input_tokens >= 0) AND
        (actual_output_tokens IS NULL OR actual_output_tokens >= 0) AND
        (actual_cost_minor_units IS NULL OR actual_cost_minor_units >= 0)
      ),
      CONSTRAINT rinovyx_ai_reservation_state CHECK (
        state IN ('RESERVED','DISPATCHED','SETTLED','RELEASED','UNKNOWN_OUTCOME','RECONCILIATION_REQUIRED')
      )
    );
    CREATE INDEX rinovyx_ai_reservation_budget_window_idx
      ON public.rinovyx_ai_provider_usage_reservations(created_at, state);
    CREATE INDEX rinovyx_ai_reservation_tenant_history_idx
      ON public.rinovyx_ai_provider_usage_reservations(tenant_id, created_at DESC);

    CREATE TABLE public.rinovyx_ai_provider_usage_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      reservation_id uuid NOT NULL,
      event_type varchar(40) NOT NULL,
      reserved_amount_minor_units bigint NOT NULL,
      actual_amount_minor_units bigint,
      evidence_hash varchar(64),
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY (tenant_id, reservation_id)
        REFERENCES public.rinovyx_ai_provider_usage_reservations(tenant_id, reservation_id) ON DELETE RESTRICT,
      CHECK (event_type IN ('RESERVED','DISPATCHED','SETTLED','RELEASED','UNKNOWN_OUTCOME','RECONCILIATION_REQUIRED')),
      CHECK (reserved_amount_minor_units >= 0),
      CHECK (actual_amount_minor_units IS NULL OR actual_amount_minor_units >= 0),
      CHECK (evidence_hash IS NULL OR evidence_hash ~ '^[a-f0-9]{64}$'),
      CHECK (jsonb_typeof(metadata) = 'object')
    );
    CREATE INDEX rinovyx_ai_usage_events_reservation_idx
      ON public.rinovyx_ai_provider_usage_events(tenant_id, reservation_id, created_at);

    CREATE TABLE public.rinovyx_ai_provider_cost_observations (
      observation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      reservation_id uuid NOT NULL,
      provider_id varchar(100) NOT NULL,
      model_id varchar(160) NOT NULL,
      pricing_version varchar(100) NOT NULL,
      currency_code varchar(3) NOT NULL,
      input_tokens bigint NOT NULL,
      output_tokens bigint NOT NULL,
      actual_cost_minor_units bigint NOT NULL,
      reconciliation_state varchar(32) NOT NULL,
      provider_request_id varchar(200),
      evidence_hash varchar(64) NOT NULL,
      observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY (tenant_id, reservation_id)
        REFERENCES public.rinovyx_ai_provider_usage_reservations(tenant_id, reservation_id) ON DELETE RESTRICT,
      UNIQUE (tenant_id, reservation_id),
      CHECK (currency_code ~ '^[A-Z]{3}$'),
      CHECK (input_tokens >= 0 AND output_tokens >= 0 AND actual_cost_minor_units >= 0),
      CHECK (reconciliation_state IN ('MATCHED','VARIANCE_OPEN')),
      CHECK (evidence_hash ~ '^[a-f0-9]{64}$')
    );
    CREATE INDEX rinovyx_ai_provider_cost_history_idx
      ON public.rinovyx_ai_provider_cost_observations(observed_at DESC, reconciliation_state);

    CREATE FUNCTION public.reject_rinovyx_ai_ledger_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX AI usage and provider-cost evidence is append-only'
        USING ERRCODE = '23514';
    END;
    $function$;
    CREATE TRIGGER rinovyx_ai_usage_events_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_ai_provider_usage_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ai_ledger_mutation();
    CREATE TRIGGER rinovyx_ai_cost_observations_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_ai_provider_cost_observations
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_ai_ledger_mutation();

    ALTER TABLE public.rinovyx_ai_provider_usage_reservations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_ai_provider_usage_reservations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ai_reservations_tenant_scope
      ON public.rinovyx_ai_provider_usage_reservations
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_ai_provider_usage_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_ai_provider_usage_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ai_usage_events_tenant_scope
      ON public.rinovyx_ai_provider_usage_events
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_ai_provider_cost_observations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_ai_provider_cost_observations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_ai_provider_cost_tenant_scope
      ON public.rinovyx_ai_provider_cost_observations
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_ai_provider_budget_policy FROM PUBLIC, infinyx_app;
    REVOKE ALL ON public.rinovyx_ai_provider_usage_reservations FROM PUBLIC, infinyx_app;
    REVOKE ALL ON public.rinovyx_ai_provider_usage_events FROM PUBLIC, infinyx_app;
    REVOKE ALL ON public.rinovyx_ai_provider_cost_observations FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_ai_ledger_mutation() FROM PUBLIC, infinyx_app;

    CREATE FUNCTION public.rinovyx_reserve_ai_provider_usage(
      requested_tenant_id text,
      requested_operation_class varchar(80),
      requested_idempotency_key varchar(200),
      requested_request_fingerprint varchar(64),
      requested_reservation_id uuid
    )
    RETURNS TABLE (
      reservation_id uuid, provider_id text, model_id text, pricing_version text,
      currency_code varchar(3), maximum_input_tokens bigint, maximum_output_tokens bigint,
      reserved_maximum_minor_units bigint, state varchar(32)
    )
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      policy public.rinovyx_ai_provider_budget_policy%ROWTYPE;
      existing public.rinovyx_ai_provider_usage_reservations%ROWTYPE;
      calculated_maximum numeric;
      daily_reserved numeric;
      monthly_reserved numeric;
    BEGIN
      IF requested_tenant_id IS NULL OR
         current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_operation_class IS NULL OR length(trim(requested_operation_class)) NOT BETWEEN 1 AND 80 OR
         requested_idempotency_key IS NULL OR length(trim(requested_idempotency_key)) NOT BETWEEN 1 AND 200 OR
         requested_request_fingerprint IS NULL OR requested_request_fingerprint !~ '^[a-f0-9]{64}
        RAISE EXCEPTION 'AI usage reservation authorization or input invalid' USING ERRCODE = '42501';
      END IF;

      SELECT * INTO policy FROM public.rinovyx_ai_provider_budget_policy
       WHERE policy_id = 1 FOR UPDATE;
      IF NOT FOUND OR NOT policy.enabled THEN RETURN; END IF;

      SELECT * INTO existing FROM public.rinovyx_ai_provider_usage_reservations r
       WHERE r.tenant_id = requested_tenant_id
         AND r.operation_class = requested_operation_class
         AND r.idempotency_key = requested_idempotency_key;
      IF FOUND THEN
        IF existing.request_fingerprint <> requested_request_fingerprint THEN
          RAISE EXCEPTION 'AI usage idempotency key fingerprint conflict' USING ERRCODE = '23505';
        END IF;
        RETURN QUERY SELECT existing.reservation_id, existing.provider_id::text, existing.model_id::text,
          existing.pricing_version::text, existing.currency_code, existing.maximum_input_tokens,
          existing.maximum_output_tokens, existing.reserved_maximum_minor_units, existing.state;
        RETURN;
      END IF;

      calculated_maximum :=
        ceil((policy.maximum_input_tokens::numeric * policy.input_price_minor_units_per_million::numeric) / 1000000) +
        ceil((policy.maximum_output_tokens::numeric * policy.output_price_minor_units_per_million::numeric) / 1000000);
      IF calculated_maximum > 9223372036854775807 THEN
        RAISE EXCEPTION 'AI maximum reservation exceeds bigint range' USING ERRCODE = '22003';
      END IF;

      SELECT COALESCE(sum(CASE
        WHEN state = 'SETTLED' THEN actual_cost_minor_units
        WHEN state = 'RECONCILIATION_REQUIRED' THEN GREATEST(COALESCE(actual_cost_minor_units, 0), reserved_maximum_minor_units)
        WHEN state IN ('RESERVED','DISPATCHED','UNKNOWN_OUTCOME') THEN reserved_maximum_minor_units
        ELSE 0 END), 0)
        INTO daily_reserved
        FROM public.rinovyx_ai_provider_usage_reservations
       WHERE created_at >= date_trunc('day', clock_timestamp());

      SELECT COALESCE(sum(CASE
        WHEN state = 'SETTLED' THEN actual_cost_minor_units
        WHEN state IN ('RESERVED','DISPATCHED','UNKNOWN_OUTCOME','RECONCILIATION_REQUIRED') THEN reserved_maximum_minor_units
        ELSE 0 END), 0)
        INTO monthly_reserved
        FROM public.rinovyx_ai_provider_usage_reservations
       WHERE created_at >= date_trunc('month', clock_timestamp());

      IF (SELECT count(*) FROM public.rinovyx_ai_provider_usage_reservations active
           WHERE active.tenant_id = requested_tenant_id
             AND active.state IN ('RESERVED','DISPATCHED','UNKNOWN_OUTCOME','RECONCILIATION_REQUIRED')) >=
           policy.maximum_active_reservations_per_tenant OR
         daily_reserved + calculated_maximum > policy.daily_budget_minor_units OR
         monthly_reserved + calculated_maximum > policy.monthly_budget_minor_units THEN
        RETURN;
      END IF;

      INSERT INTO public.rinovyx_ai_provider_usage_reservations (
        reservation_id, tenant_id, operation_class, idempotency_key, request_fingerprint,
        provider_id, model_id, pricing_version, currency_code,
        input_price_minor_units_per_million, output_price_minor_units_per_million,
        maximum_input_tokens, maximum_output_tokens, reserved_maximum_minor_units
      ) VALUES (
        requested_reservation_id, requested_tenant_id, requested_operation_class,
        requested_idempotency_key, requested_request_fingerprint,
        policy.provider_id, policy.model_id, policy.pricing_version, policy.currency_code,
        policy.input_price_minor_units_per_million, policy.output_price_minor_units_per_million,
        policy.maximum_input_tokens, policy.maximum_output_tokens, calculated_maximum::bigint
      );

      INSERT INTO public.rinovyx_ai_provider_usage_events (
        event_id, tenant_id, reservation_id, event_type, reserved_amount_minor_units
      ) VALUES (gen_random_uuid(), requested_tenant_id, requested_reservation_id, 'RESERVED', calculated_maximum::bigint);

      RETURN QUERY SELECT requested_reservation_id, policy.provider_id, policy.model_id,
        policy.pricing_version, policy.currency_code, policy.maximum_input_tokens,
        policy.maximum_output_tokens, calculated_maximum::bigint, 'RESERVED'::varchar(32);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_mark_ai_provider_usage_dispatched(
      requested_tenant_id text, requested_reservation_id uuid
    ) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public SET row_security = off
    AS $function$
    DECLARE current_state text;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL THEN
        RAISE EXCEPTION 'AI usage tenant context mismatch' USING ERRCODE = '42501';
      END IF;
      SELECT state INTO current_state FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id = requested_tenant_id AND reservation_id = requested_reservation_id FOR UPDATE;
      IF current_state IS NULL THEN RAISE EXCEPTION 'AI reservation not found' USING ERRCODE = 'P0002'; END IF;
      IF current_state = 'DISPATCHED' THEN RETURN false; END IF;
      IF current_state <> 'RESERVED' THEN RAISE EXCEPTION 'AI reservation is not dispatchable' USING ERRCODE = '55000'; END IF;
      UPDATE public.rinovyx_ai_provider_usage_reservations SET state = 'DISPATCHED', updated_at = clock_timestamp()
       WHERE tenant_id = requested_tenant_id AND reservation_id = requested_reservation_id;
      INSERT INTO public.rinovyx_ai_provider_usage_events(event_id,tenant_id,reservation_id,event_type,reserved_amount_minor_units)
       SELECT gen_random_uuid(),tenant_id,reservation_id,'DISPATCHED',reserved_maximum_minor_units
       FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      RETURN true;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_mark_ai_provider_usage_unknown(
      requested_tenant_id text, requested_reservation_id uuid
    ) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public SET row_security = off
    AS $function$
    DECLARE current_state text;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL THEN
        RAISE EXCEPTION 'AI usage tenant context mismatch' USING ERRCODE = '42501';
      END IF;
      SELECT state INTO current_state FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id = requested_tenant_id AND reservation_id = requested_reservation_id FOR UPDATE;
      IF current_state IS NULL THEN RAISE EXCEPTION 'AI reservation not found' USING ERRCODE = 'P0002'; END IF;
      IF current_state = 'UNKNOWN_OUTCOME' THEN RETURN; END IF;
      IF current_state NOT IN ('RESERVED','DISPATCHED') THEN
        RAISE EXCEPTION 'AI reservation cannot enter UNKNOWN_OUTCOME' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_ai_provider_usage_reservations SET state = 'UNKNOWN_OUTCOME', updated_at = clock_timestamp()
       WHERE tenant_id = requested_tenant_id AND reservation_id = requested_reservation_id;
      INSERT INTO public.rinovyx_ai_provider_usage_events(event_id,tenant_id,reservation_id,event_type,reserved_amount_minor_units)
       SELECT gen_random_uuid(),tenant_id,reservation_id,'UNKNOWN_OUTCOME',reserved_maximum_minor_units
       FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_settle_ai_provider_usage(
      requested_tenant_id text, requested_reservation_id uuid,
      requested_input_tokens bigint, requested_output_tokens bigint,
      requested_provider_request_id varchar(200), requested_evidence_hash varchar(64)
    ) RETURNS varchar(32)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public SET row_security = off
    AS $function$
    DECLARE r public.rinovyx_ai_provider_usage_reservations%ROWTYPE;
      actual_cost numeric;
      next_state varchar(32);
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_input_tokens < 0 OR requested_output_tokens < 0 OR
         requested_evidence_hash !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'AI usage settlement authorization or evidence invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO r FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'AI reservation not found' USING ERRCODE = 'P0002'; END IF;
      IF r.state = 'SETTLED' THEN
        IF r.actual_input_tokens IS DISTINCT FROM requested_input_tokens OR
           r.actual_output_tokens IS DISTINCT FROM requested_output_tokens THEN
          RAISE EXCEPTION 'Conflicting duplicate AI settlement evidence' USING ERRCODE = '23505';
        END IF;
        RETURN 'SETTLED';
      END IF;
      IF r.state NOT IN ('DISPATCHED','UNKNOWN_OUTCOME','RECONCILIATION_REQUIRED') THEN
        RAISE EXCEPTION 'AI reservation cannot be settled from current state' USING ERRCODE = '55000';
      END IF;
      IF requested_input_tokens > r.maximum_input_tokens OR requested_output_tokens > r.maximum_output_tokens THEN
        RAISE EXCEPTION 'Provider usage exceeds configured token ceiling' USING ERRCODE = '22003';
      END IF;
      actual_cost :=
        ceil((requested_input_tokens::numeric * r.input_price_minor_units_per_million::numeric) / 1000000) +
        ceil((requested_output_tokens::numeric * r.output_price_minor_units_per_million::numeric) / 1000000);
      next_state := CASE WHEN actual_cost <= r.reserved_maximum_minor_units THEN 'SETTLED' ELSE 'RECONCILIATION_REQUIRED' END;
      UPDATE public.rinovyx_ai_provider_usage_reservations
         SET actual_input_tokens=requested_input_tokens, actual_output_tokens=requested_output_tokens,
             actual_cost_minor_units=actual_cost::bigint, state=next_state, updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      INSERT INTO public.rinovyx_ai_provider_cost_observations(
        observation_id,tenant_id,reservation_id,provider_id,model_id,pricing_version,currency_code,
        input_tokens,output_tokens,actual_cost_minor_units,reconciliation_state,provider_request_id,evidence_hash
      ) VALUES (
        gen_random_uuid(),r.tenant_id,r.reservation_id,r.provider_id,r.model_id,r.pricing_version,r.currency_code,
        requested_input_tokens,requested_output_tokens,actual_cost::bigint,
        CASE WHEN next_state='SETTLED' THEN 'MATCHED' ELSE 'VARIANCE_OPEN' END,
        requested_provider_request_id,requested_evidence_hash
      ) ON CONFLICT (tenant_id,reservation_id) DO NOTHING;
      INSERT INTO public.rinovyx_ai_provider_usage_events(
        event_id,tenant_id,reservation_id,event_type,reserved_amount_minor_units,actual_amount_minor_units,evidence_hash
      ) VALUES (
        gen_random_uuid(),r.tenant_id,r.reservation_id,next_state,r.reserved_maximum_minor_units,actual_cost::bigint,requested_evidence_hash
      );
      RETURN next_state;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_release_ai_provider_usage(
      requested_tenant_id text, requested_reservation_id uuid, requested_evidence_hash varchar(64)
    ) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public SET row_security = off
    AS $function$
    DECLARE r public.rinovyx_ai_provider_usage_reservations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_evidence_hash !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'AI usage release authorization or evidence invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO r FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'AI reservation not found' USING ERRCODE = 'P0002'; END IF;
      IF r.state = 'RELEASED' THEN RETURN; END IF;
      IF r.state <> 'RESERVED' THEN RAISE EXCEPTION 'Only a proven pre-dispatch reservation may be released' USING ERRCODE = '55000'; END IF;
      UPDATE public.rinovyx_ai_provider_usage_reservations SET state='RELEASED', updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      INSERT INTO public.rinovyx_ai_provider_usage_events(
        event_id,tenant_id,reservation_id,event_type,reserved_amount_minor_units,actual_amount_minor_units,evidence_hash
      ) VALUES (gen_random_uuid(),r.tenant_id,r.reservation_id,'RELEASED',r.reserved_maximum_minor_units,0,requested_evidence_hash);
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_reserve_ai_provider_usage(text,varchar,varchar,varchar,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_mark_ai_provider_usage_dispatched(text,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_mark_ai_provider_usage_unknown(text,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_settle_ai_provider_usage(text,uuid,bigint,bigint,varchar,varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_release_ai_provider_usage(text,uuid,varchar) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_reserve_ai_provider_usage(text,varchar,varchar,varchar,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_mark_ai_provider_usage_dispatched(text,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_mark_ai_provider_usage_unknown(text,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_settle_ai_provider_usage(text,uuid,bigint,bigint,varchar,varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_release_ai_provider_usage(text,uuid,varchar) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 095 is forward-only to preserve AI usage reservations and provider-cost evidence.');
};
 THEN
        RAISE EXCEPTION 'AI usage reservation authorization or input invalid' USING ERRCODE = '42501';
      END IF;

      SELECT * INTO policy FROM public.rinovyx_ai_provider_budget_policy
       WHERE policy_id = 1 FOR UPDATE;
      IF NOT FOUND OR NOT policy.enabled THEN RETURN; END IF;

      SELECT * INTO existing FROM public.rinovyx_ai_provider_usage_reservations r
       WHERE r.tenant_id = requested_tenant_id
         AND r.operation_class = requested_operation_class
         AND r.idempotency_key = requested_idempotency_key;
      IF FOUND THEN
        IF existing.request_fingerprint <> requested_request_fingerprint THEN
          RAISE EXCEPTION 'AI usage idempotency key fingerprint conflict' USING ERRCODE = '23505';
        END IF;
        RETURN QUERY SELECT existing.reservation_id, existing.provider_id::text, existing.model_id::text,
          existing.pricing_version::text, existing.currency_code, existing.maximum_input_tokens,
          existing.maximum_output_tokens, existing.reserved_maximum_minor_units, existing.state;
        RETURN;
      END IF;

      calculated_maximum :=
        ceil((policy.maximum_input_tokens::numeric * policy.input_price_minor_units_per_million::numeric) / 1000000) +
        ceil((policy.maximum_output_tokens::numeric * policy.output_price_minor_units_per_million::numeric) / 1000000);
      IF calculated_maximum > 9223372036854775807 THEN
        RAISE EXCEPTION 'AI maximum reservation exceeds bigint range' USING ERRCODE = '22003';
      END IF;

      SELECT COALESCE(sum(CASE
        WHEN state = 'SETTLED' THEN actual_cost_minor_units
        WHEN state = 'RECONCILIATION_REQUIRED' THEN GREATEST(COALESCE(actual_cost_minor_units, 0), reserved_maximum_minor_units)
        WHEN state IN ('RESERVED','DISPATCHED','UNKNOWN_OUTCOME') THEN reserved_maximum_minor_units
        ELSE 0 END), 0)
        INTO daily_reserved
        FROM public.rinovyx_ai_provider_usage_reservations
       WHERE created_at >= date_trunc('day', clock_timestamp());

      SELECT COALESCE(sum(CASE
        WHEN state = 'SETTLED' THEN actual_cost_minor_units
        WHEN state IN ('RESERVED','DISPATCHED','UNKNOWN_OUTCOME','RECONCILIATION_REQUIRED') THEN reserved_maximum_minor_units
        ELSE 0 END), 0)
        INTO monthly_reserved
        FROM public.rinovyx_ai_provider_usage_reservations
       WHERE created_at >= date_trunc('month', clock_timestamp());

      IF (SELECT count(*) FROM public.rinovyx_ai_provider_usage_reservations active
           WHERE active.tenant_id = requested_tenant_id
             AND active.state IN ('RESERVED','DISPATCHED','UNKNOWN_OUTCOME','RECONCILIATION_REQUIRED')) >=
           policy.maximum_active_reservations_per_tenant OR
         daily_reserved + calculated_maximum > policy.daily_budget_minor_units OR
         monthly_reserved + calculated_maximum > policy.monthly_budget_minor_units THEN
        RETURN;
      END IF;

      INSERT INTO public.rinovyx_ai_provider_usage_reservations (
        reservation_id, tenant_id, operation_class, idempotency_key, request_fingerprint,
        provider_id, model_id, pricing_version, currency_code,
        input_price_minor_units_per_million, output_price_minor_units_per_million,
        maximum_input_tokens, maximum_output_tokens, reserved_maximum_minor_units
      ) VALUES (
        requested_reservation_id, requested_tenant_id, requested_operation_class,
        requested_idempotency_key, requested_request_fingerprint,
        policy.provider_id, policy.model_id, policy.pricing_version, policy.currency_code,
        policy.input_price_minor_units_per_million, policy.output_price_minor_units_per_million,
        policy.maximum_input_tokens, policy.maximum_output_tokens, calculated_maximum::bigint
      );

      INSERT INTO public.rinovyx_ai_provider_usage_events (
        event_id, tenant_id, reservation_id, event_type, reserved_amount_minor_units
      ) VALUES (gen_random_uuid(), requested_tenant_id, requested_reservation_id, 'RESERVED', calculated_maximum::bigint);

      RETURN QUERY SELECT requested_reservation_id, policy.provider_id, policy.model_id,
        policy.pricing_version, policy.currency_code, policy.maximum_input_tokens,
        policy.maximum_output_tokens, calculated_maximum::bigint, 'RESERVED'::varchar(32);
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_mark_ai_provider_usage_dispatched(
      requested_tenant_id text, requested_reservation_id uuid
    ) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public SET row_security = off
    AS $function$
    DECLARE current_state text;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL THEN
        RAISE EXCEPTION 'AI usage tenant context mismatch' USING ERRCODE = '42501';
      END IF;
      SELECT state INTO current_state FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id = requested_tenant_id AND reservation_id = requested_reservation_id FOR UPDATE;
      IF current_state IS NULL THEN RAISE EXCEPTION 'AI reservation not found' USING ERRCODE = 'P0002'; END IF;
      IF current_state = 'DISPATCHED' THEN RETURN false; END IF;
      IF current_state <> 'RESERVED' THEN RAISE EXCEPTION 'AI reservation is not dispatchable' USING ERRCODE = '55000'; END IF;
      UPDATE public.rinovyx_ai_provider_usage_reservations SET state = 'DISPATCHED', updated_at = clock_timestamp()
       WHERE tenant_id = requested_tenant_id AND reservation_id = requested_reservation_id;
      INSERT INTO public.rinovyx_ai_provider_usage_events(event_id,tenant_id,reservation_id,event_type,reserved_amount_minor_units)
       SELECT gen_random_uuid(),tenant_id,reservation_id,'DISPATCHED',reserved_maximum_minor_units
       FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      RETURN true;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_mark_ai_provider_usage_unknown(
      requested_tenant_id text, requested_reservation_id uuid
    ) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public SET row_security = off
    AS $function$
    DECLARE current_state text;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL THEN
        RAISE EXCEPTION 'AI usage tenant context mismatch' USING ERRCODE = '42501';
      END IF;
      SELECT state INTO current_state FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id = requested_tenant_id AND reservation_id = requested_reservation_id FOR UPDATE;
      IF current_state IS NULL THEN RAISE EXCEPTION 'AI reservation not found' USING ERRCODE = 'P0002'; END IF;
      IF current_state = 'UNKNOWN_OUTCOME' THEN RETURN; END IF;
      IF current_state NOT IN ('RESERVED','DISPATCHED') THEN
        RAISE EXCEPTION 'AI reservation cannot enter UNKNOWN_OUTCOME' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_ai_provider_usage_reservations SET state = 'UNKNOWN_OUTCOME', updated_at = clock_timestamp()
       WHERE tenant_id = requested_tenant_id AND reservation_id = requested_reservation_id;
      INSERT INTO public.rinovyx_ai_provider_usage_events(event_id,tenant_id,reservation_id,event_type,reserved_amount_minor_units)
       SELECT gen_random_uuid(),tenant_id,reservation_id,'UNKNOWN_OUTCOME',reserved_maximum_minor_units
       FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_settle_ai_provider_usage(
      requested_tenant_id text, requested_reservation_id uuid,
      requested_input_tokens bigint, requested_output_tokens bigint,
      requested_provider_request_id varchar(200), requested_evidence_hash varchar(64)
    ) RETURNS varchar(32)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public SET row_security = off
    AS $function$
    DECLARE r public.rinovyx_ai_provider_usage_reservations%ROWTYPE;
      actual_cost numeric;
      next_state varchar(32);
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_input_tokens < 0 OR requested_output_tokens < 0 OR
         requested_evidence_hash !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'AI usage settlement authorization or evidence invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO r FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'AI reservation not found' USING ERRCODE = 'P0002'; END IF;
      IF r.state = 'SETTLED' THEN
        IF r.actual_input_tokens IS DISTINCT FROM requested_input_tokens OR
           r.actual_output_tokens IS DISTINCT FROM requested_output_tokens THEN
          RAISE EXCEPTION 'Conflicting duplicate AI settlement evidence' USING ERRCODE = '23505';
        END IF;
        RETURN 'SETTLED';
      END IF;
      IF r.state NOT IN ('DISPATCHED','UNKNOWN_OUTCOME','RECONCILIATION_REQUIRED') THEN
        RAISE EXCEPTION 'AI reservation cannot be settled from current state' USING ERRCODE = '55000';
      END IF;
      IF requested_input_tokens > r.maximum_input_tokens OR requested_output_tokens > r.maximum_output_tokens THEN
        RAISE EXCEPTION 'Provider usage exceeds configured token ceiling' USING ERRCODE = '22003';
      END IF;
      actual_cost :=
        ceil((requested_input_tokens::numeric * r.input_price_minor_units_per_million::numeric) / 1000000) +
        ceil((requested_output_tokens::numeric * r.output_price_minor_units_per_million::numeric) / 1000000);
      next_state := CASE WHEN actual_cost <= r.reserved_maximum_minor_units THEN 'SETTLED' ELSE 'RECONCILIATION_REQUIRED' END;
      UPDATE public.rinovyx_ai_provider_usage_reservations
         SET actual_input_tokens=requested_input_tokens, actual_output_tokens=requested_output_tokens,
             actual_cost_minor_units=actual_cost::bigint, state=next_state, updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      INSERT INTO public.rinovyx_ai_provider_cost_observations(
        observation_id,tenant_id,reservation_id,provider_id,model_id,pricing_version,currency_code,
        input_tokens,output_tokens,actual_cost_minor_units,reconciliation_state,provider_request_id,evidence_hash
      ) VALUES (
        gen_random_uuid(),r.tenant_id,r.reservation_id,r.provider_id,r.model_id,r.pricing_version,r.currency_code,
        requested_input_tokens,requested_output_tokens,actual_cost::bigint,
        CASE WHEN next_state='SETTLED' THEN 'MATCHED' ELSE 'VARIANCE_OPEN' END,
        requested_provider_request_id,requested_evidence_hash
      ) ON CONFLICT (tenant_id,reservation_id) DO NOTHING;
      INSERT INTO public.rinovyx_ai_provider_usage_events(
        event_id,tenant_id,reservation_id,event_type,reserved_amount_minor_units,actual_amount_minor_units,evidence_hash
      ) VALUES (
        gen_random_uuid(),r.tenant_id,r.reservation_id,next_state,r.reserved_maximum_minor_units,actual_cost::bigint,requested_evidence_hash
      );
      RETURN next_state;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_release_ai_provider_usage(
      requested_tenant_id text, requested_reservation_id uuid, requested_evidence_hash varchar(64)
    ) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public SET row_security = off
    AS $function$
    DECLARE r public.rinovyx_ai_provider_usage_reservations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_evidence_hash !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'AI usage release authorization or evidence invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO r FROM public.rinovyx_ai_provider_usage_reservations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'AI reservation not found' USING ERRCODE = 'P0002'; END IF;
      IF r.state = 'RELEASED' THEN RETURN; END IF;
      IF r.state <> 'RESERVED' THEN RAISE EXCEPTION 'Only a proven pre-dispatch reservation may be released' USING ERRCODE = '55000'; END IF;
      UPDATE public.rinovyx_ai_provider_usage_reservations SET state='RELEASED', updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      INSERT INTO public.rinovyx_ai_provider_usage_events(
        event_id,tenant_id,reservation_id,event_type,reserved_amount_minor_units,actual_amount_minor_units,evidence_hash
      ) VALUES (gen_random_uuid(),r.tenant_id,r.reservation_id,'RELEASED',r.reserved_maximum_minor_units,0,requested_evidence_hash);
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_reserve_ai_provider_usage(text,varchar,varchar,varchar,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_mark_ai_provider_usage_dispatched(text,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_mark_ai_provider_usage_unknown(text,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_settle_ai_provider_usage(text,uuid,bigint,bigint,varchar,varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_release_ai_provider_usage(text,uuid,varchar) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_reserve_ai_provider_usage(text,varchar,varchar,varchar,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_mark_ai_provider_usage_dispatched(text,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_mark_ai_provider_usage_unknown(text,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_settle_ai_provider_usage(text,uuid,bigint,bigint,varchar,varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_release_ai_provider_usage(text,uuid,varchar) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 095 is forward-only to preserve AI usage reservations and provider-cost evidence.');
};
