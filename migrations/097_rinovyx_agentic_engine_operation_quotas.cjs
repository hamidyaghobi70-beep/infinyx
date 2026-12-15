exports.shorthands = undefined;

/**
 * Versioned, tenant-scoped operation quotas for the reusable agentic engine.
 * Admission is serialized per tenant and idempotent replays do not consume quota.
 * This is an operation allowance, not commercial billing or provider-token spend.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_agentic_engine_quota_policies (
      tenant_id text PRIMARY KEY REFERENCES public.tenants(id) ON DELETE RESTRICT,
      policy_version varchar(40) NOT NULL,
      daily_operation_limit integer NOT NULL,
      monthly_operation_limit integer NOT NULL,
      enabled boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_agentic_quota_policy_version CHECK (length(trim(policy_version)) BETWEEN 1 AND 40),
      CONSTRAINT rinovyx_agentic_quota_policy_limits CHECK (
        daily_operation_limit BETWEEN 0 AND 1000000 AND
        monthly_operation_limit BETWEEN 0 AND 10000000 AND
        monthly_operation_limit >= daily_operation_limit
      )
    );
    INSERT INTO public.rinovyx_agentic_engine_quota_policies
      (tenant_id,policy_version,daily_operation_limit,monthly_operation_limit)
    SELECT id,'v1-free-2026-12',20,300 FROM public.tenants
    ON CONFLICT (tenant_id) DO NOTHING;

    CREATE TABLE public.rinovyx_agentic_engine_quota_usage (
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      period_kind varchar(8) NOT NULL CHECK (period_kind IN ('day','month')),
      period_start date NOT NULL,
      operation_count integer NOT NULL DEFAULT 0 CHECK (operation_count >= 0),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (tenant_id,period_kind,period_start)
    );

    ALTER TABLE public.rinovyx_agentic_engine_quota_policies ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_agentic_engine_quota_policies FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_agentic_quota_policy_tenant_scope
      ON public.rinovyx_agentic_engine_quota_policies
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id',true),''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id',true),''));

    ALTER TABLE public.rinovyx_agentic_engine_quota_usage ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_agentic_engine_quota_usage FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_agentic_quota_usage_tenant_scope
      ON public.rinovyx_agentic_engine_quota_usage
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id',true),''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id',true),''));

    REVOKE ALL ON public.rinovyx_agentic_engine_quota_policies FROM PUBLIC, infinyx_app;
    REVOKE ALL ON public.rinovyx_agentic_engine_quota_usage FROM PUBLIC, infinyx_app;

    CREATE FUNCTION public.seed_rinovyx_agentic_engine_quota_policy()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      INSERT INTO public.rinovyx_agentic_engine_quota_policies
        (tenant_id,policy_version,daily_operation_limit,monthly_operation_limit)
      VALUES (NEW.id,'v1-free-2026-12',20,300)
      ON CONFLICT (tenant_id) DO NOTHING;
      RETURN NEW;
    END;
    $function$;
    REVOKE ALL ON FUNCTION public.seed_rinovyx_agentic_engine_quota_policy() FROM PUBLIC, infinyx_app;
    CREATE TRIGGER tenants_seed_agentic_quota_policy
      AFTER INSERT ON public.tenants
      FOR EACH ROW EXECUTE FUNCTION public.seed_rinovyx_agentic_engine_quota_policy();

    CREATE FUNCTION public.rinovyx_agentic_engine_reserve_with_quota(
      requested_tenant_id text,
      requested_operation_id varchar(200),
      requested_idempotency_key varchar(200),
      requested_operation varchar(40),
      requested_request_fingerprint varchar(64),
      requested_reservation_id uuid
    ) RETURNS TABLE(reservation_id uuid,replay boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE policy public.rinovyx_agentic_engine_quota_policies%ROWTYPE;
      existing public.rinovyx_agentic_engine_operations%ROWTYPE;
      admitted_reservation_id uuid;
      admitted_replay boolean;
      day_count integer;
      month_count integer;
      day_start date := current_date;
      month_start date := date_trunc('month',current_date)::date;
    BEGIN
      IF requested_tenant_id IS NULL OR
         current_setting('app.tenant_id',true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id',true),'') IS NULL THEN
        RAISE EXCEPTION 'Agentic quota authorization invalid' USING ERRCODE = '42501';
      END IF;

      SELECT * INTO policy
        FROM public.rinovyx_agentic_engine_quota_policies
       WHERE tenant_id=requested_tenant_id
       FOR UPDATE;
      IF NOT FOUND OR NOT policy.enabled THEN
        RETURN;
      END IF;

      SELECT * INTO existing
        FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id
         AND (idempotency_key=requested_idempotency_key OR operation_id=requested_operation_id)
       LIMIT 1;
      IF FOUND THEN
        RETURN QUERY SELECT reserved.reservation_id,reserved.replay
          FROM public.rinovyx_agentic_engine_reserve(
            requested_tenant_id,requested_operation_id,requested_idempotency_key,
            requested_operation,requested_request_fingerprint,requested_reservation_id
          ) reserved;
        RETURN;
      END IF;

      SELECT COALESCE(max(operation_count),0) INTO day_count
        FROM public.rinovyx_agentic_engine_quota_usage
       WHERE tenant_id=requested_tenant_id AND period_kind='day' AND period_start=day_start;
      SELECT COALESCE(max(operation_count),0) INTO month_count
        FROM public.rinovyx_agentic_engine_quota_usage
       WHERE tenant_id=requested_tenant_id AND period_kind='month' AND period_start=month_start;
      IF day_count >= policy.daily_operation_limit OR month_count >= policy.monthly_operation_limit THEN
        RETURN;
      END IF;

      SELECT reserved.reservation_id,reserved.replay
        INTO admitted_reservation_id,admitted_replay
        FROM public.rinovyx_agentic_engine_reserve(
          requested_tenant_id,requested_operation_id,requested_idempotency_key,
          requested_operation,requested_request_fingerprint,requested_reservation_id
        ) reserved;
      IF NOT FOUND THEN RETURN; END IF;
      IF NOT admitted_replay THEN
        INSERT INTO public.rinovyx_agentic_engine_quota_usage
          (tenant_id,period_kind,period_start,operation_count)
        VALUES
          (requested_tenant_id,'day',day_start,1),
          (requested_tenant_id,'month',month_start,1)
        ON CONFLICT (tenant_id,period_kind,period_start)
        DO UPDATE SET operation_count=public.rinovyx_agentic_engine_quota_usage.operation_count+1,
                      updated_at=clock_timestamp();
      END IF;
      RETURN QUERY SELECT admitted_reservation_id,admitted_replay;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_reserve_with_quota(text,varchar,varchar,varchar,varchar,uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_reserve_with_quota(text,varchar,varchar,varchar,varchar,uuid) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 097 is forward-only to preserve tenant quota admission evidence.');
};
