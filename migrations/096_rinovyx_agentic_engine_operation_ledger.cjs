exports.shorthands = undefined;

/**
 * Durable idempotency, dispatch, result replay and outcome reconciliation for
 * the reusable agentic engine. Commercial billing and provider token spend
 * remain separate ledgers.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_agentic_engine_operations (
      reservation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      operation_id varchar(200) NOT NULL,
      idempotency_key varchar(200) NOT NULL,
      operation varchar(40) NOT NULL,
      request_fingerprint varchar(64) NOT NULL,
      state varchar(32) NOT NULL DEFAULT 'RESERVED',
      usage_quantity bigint,
      usage_unit varchar(16),
      result_fingerprint varchar(64),
      result jsonb,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_agentic_operation_tenant_reservation_unique UNIQUE (tenant_id, reservation_id),
      CONSTRAINT rinovyx_agentic_operation_idempotency_unique UNIQUE (tenant_id, idempotency_key),
      CONSTRAINT rinovyx_agentic_operation_operation_id_unique UNIQUE (tenant_id, operation_id),
      CONSTRAINT rinovyx_agentic_operation_kind CHECK (operation IN ('marketing_draft','performance_report')),
      CONSTRAINT rinovyx_agentic_operation_fingerprints CHECK (
        request_fingerprint ~ '^[a-f0-9]{64}$' AND
        (result_fingerprint IS NULL OR result_fingerprint ~ '^[a-f0-9]{64}$')
      ),
      CONSTRAINT rinovyx_agentic_operation_state CHECK (
        state IN ('RESERVED','DISPATCHED','COMPLETED','UNKNOWN_OUTCOME')
      ),
      CONSTRAINT rinovyx_agentic_operation_usage CHECK (
        (usage_quantity IS NULL AND usage_unit IS NULL) OR
        (usage_quantity >= 0 AND usage_unit IN ('operation','token','event'))
      ),
      CONSTRAINT rinovyx_agentic_operation_completion CHECK (
        (state <> 'COMPLETED') OR
        (usage_quantity IS NOT NULL AND usage_unit IS NOT NULL AND
         result_fingerprint IS NOT NULL AND result IS NOT NULL)
      ),
      CONSTRAINT rinovyx_agentic_operation_result_state CHECK (
        (result IS NULL) = (result_fingerprint IS NULL)
      )
    );
    CREATE INDEX rinovyx_agentic_operations_tenant_history_idx
      ON public.rinovyx_agentic_engine_operations(tenant_id, created_at DESC);
    CREATE INDEX rinovyx_agentic_operations_reconciliation_idx
      ON public.rinovyx_agentic_engine_operations(state, updated_at)
      WHERE state = 'UNKNOWN_OUTCOME';

    ALTER TABLE public.rinovyx_agentic_engine_operations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_agentic_engine_operations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_agentic_operations_tenant_scope
      ON public.rinovyx_agentic_engine_operations
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));


    CREATE TABLE public.rinovyx_agentic_engine_operation_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      reservation_id uuid NOT NULL,
      event_type varchar(32) NOT NULL,
      request_fingerprint varchar(64) NOT NULL,
      result_fingerprint varchar(64),
      usage_quantity bigint,
      usage_unit varchar(16),
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY (tenant_id, reservation_id)
        REFERENCES public.rinovyx_agentic_engine_operations(tenant_id, reservation_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_agentic_event_type CHECK (
        event_type IN ('RESERVED','DISPATCHED','COMPLETED','UNKNOWN_OUTCOME')
      ),
      CONSTRAINT rinovyx_agentic_event_fingerprints CHECK (
        request_fingerprint ~ '^[a-f0-9]{64}
    CREATE FUNCTION public.rinovyx_agentic_engine_reserve(
      requested_tenant_id text,
      requested_operation_id varchar(200),
      requested_idempotency_key varchar(200),
      requested_operation varchar(40),
      requested_request_fingerprint varchar(64),
      requested_reservation_id uuid
    ) RETURNS TABLE(reservation_id uuid, replay boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
      matching_rows integer;
      created_reservation_id uuid;
    BEGIN
      IF requested_tenant_id IS NULL OR
         current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_operation_id IS NULL OR length(trim(requested_operation_id)) NOT BETWEEN 1 AND 200 OR
         requested_idempotency_key IS NULL OR length(trim(requested_idempotency_key)) NOT BETWEEN 1 AND 200 OR
         requested_operation IS NULL OR requested_operation NOT IN ('marketing_draft','performance_report') OR
         requested_request_fingerprint IS NULL OR requested_request_fingerprint !~ '^[a-f0-9]{64}$' OR
         requested_reservation_id IS NULL THEN
        RAISE EXCEPTION 'Agentic operation reservation authorization or input invalid' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.rinovyx_agentic_engine_operations(
        reservation_id,tenant_id,operation_id,idempotency_key,operation,request_fingerprint
      ) VALUES (
        requested_reservation_id,requested_tenant_id,requested_operation_id,
        requested_idempotency_key,requested_operation,requested_request_fingerprint
      ) ON CONFLICT DO NOTHING
      RETURNING reservation_id INTO created_reservation_id;

      SELECT count(*) INTO matching_rows
        FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id
         AND (idempotency_key=requested_idempotency_key OR operation_id=requested_operation_id);
      IF matching_rows <> 1 THEN
        RAISE EXCEPTION 'Agentic operation idempotency or operation identifier conflict' USING ERRCODE = '23505';
      END IF;
      SELECT * INTO existing
        FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id
         AND (idempotency_key=requested_idempotency_key OR operation_id=requested_operation_id)
       FOR UPDATE;
      IF existing.idempotency_key <> requested_idempotency_key OR
         existing.operation_id <> requested_operation_id OR
         existing.operation <> requested_operation OR
         existing.request_fingerprint <> requested_request_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation idempotency or fingerprint conflict' USING ERRCODE = '23505';
      END IF;
      IF created_reservation_id IS NOT NULL THEN
        INSERT INTO public.rinovyx_agentic_engine_operation_events(
          event_id,tenant_id,reservation_id,event_type,request_fingerprint
        ) VALUES (gen_random_uuid(),requested_tenant_id,created_reservation_id,'RESERVED',requested_request_fingerprint);
      END IF;
      RETURN QUERY SELECT existing.reservation_id, existing.reservation_id <> requested_reservation_id;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_mark_dispatched(
      requested_tenant_id text, requested_reservation_id uuid, requested_fingerprint varchar(64)
    ) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Agentic dispatch authorization invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO existing FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND OR existing.request_fingerprint <> requested_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation not found or fingerprint mismatch' USING ERRCODE = 'P0002';
      END IF;
      IF existing.state = 'DISPATCHED' THEN RETURN false; END IF;
      IF existing.state <> 'RESERVED' THEN
        RAISE EXCEPTION 'Agentic operation is not dispatchable' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_agentic_engine_operations
         SET state='DISPATCHED',updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      INSERT INTO public.rinovyx_agentic_engine_operation_events(
        event_id,tenant_id,reservation_id,event_type,request_fingerprint
      ) VALUES (gen_random_uuid(),requested_tenant_id,requested_reservation_id,'DISPATCHED',requested_fingerprint);
      RETURN true;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_complete(
      requested_tenant_id text,
      requested_reservation_id uuid,
      requested_fingerprint varchar(64),
      requested_usage_quantity bigint,
      requested_usage_unit varchar(16),
      requested_result_fingerprint varchar(64),
      requested_result jsonb
    ) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' OR
         requested_usage_quantity IS NULL OR requested_usage_quantity < 0 OR
         requested_usage_unit NOT IN ('operation','token','event') OR
         requested_result_fingerprint IS NULL OR requested_result_fingerprint !~ '^[a-f0-9]{64}$' OR
         requested_result IS NULL THEN
        RAISE EXCEPTION 'Agentic completion authorization or evidence invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO existing FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND OR existing.request_fingerprint <> requested_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation not found or fingerprint mismatch' USING ERRCODE = 'P0002';
      END IF;
      IF existing.state = 'COMPLETED' THEN
        IF existing.usage_quantity IS DISTINCT FROM requested_usage_quantity OR
           existing.usage_unit IS DISTINCT FROM requested_usage_unit OR
           existing.result_fingerprint IS DISTINCT FROM requested_result_fingerprint OR
           existing.result IS DISTINCT FROM requested_result THEN
          RAISE EXCEPTION 'Conflicting duplicate agentic completion' USING ERRCODE = '23505';
        END IF;
        RETURN;
      END IF;
      IF existing.state NOT IN ('DISPATCHED','UNKNOWN_OUTCOME') THEN
        RAISE EXCEPTION 'Agentic operation cannot complete from current state' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_agentic_engine_operations
         SET state='COMPLETED',usage_quantity=requested_usage_quantity,usage_unit=requested_usage_unit,
             result_fingerprint=requested_result_fingerprint,result=requested_result,updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      INSERT INTO public.rinovyx_agentic_engine_operation_events(
        event_id,tenant_id,reservation_id,event_type,request_fingerprint,result_fingerprint,usage_quantity,usage_unit
      ) VALUES (
        gen_random_uuid(),requested_tenant_id,requested_reservation_id,'COMPLETED',
        requested_fingerprint,requested_result_fingerprint,requested_usage_quantity,requested_usage_unit
      );
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_get_completed(
      requested_tenant_id text, requested_operation_id varchar(200), requested_fingerprint varchar(64)
    ) RETURNS TABLE(result jsonb, usage_quantity bigint, usage_unit varchar(16))
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Agentic result lookup authorization invalid' USING ERRCODE = '42501';
      END IF;
      RETURN QUERY
        SELECT operation.result,operation.usage_quantity,operation.usage_unit
          FROM public.rinovyx_agentic_engine_operations operation
         WHERE operation.tenant_id=requested_tenant_id
           AND operation.operation_id=requested_operation_id
           AND operation.request_fingerprint=requested_fingerprint
           AND operation.state='COMPLETED';
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_mark_unknown(
      requested_tenant_id text, requested_reservation_id uuid, requested_fingerprint varchar(64)
    ) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Agentic outcome authorization invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO existing FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND OR existing.request_fingerprint <> requested_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation not found or fingerprint mismatch' USING ERRCODE = 'P0002';
      END IF;
      IF existing.state = 'UNKNOWN_OUTCOME' THEN RETURN; END IF;
      IF existing.state NOT IN ('RESERVED','DISPATCHED') THEN
        RAISE EXCEPTION 'Agentic operation cannot enter unknown outcome' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_agentic_engine_operations
         SET state='UNKNOWN_OUTCOME',updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      INSERT INTO public.rinovyx_agentic_engine_operation_events(
        event_id,tenant_id,reservation_id,event_type,request_fingerprint
      ) VALUES (gen_random_uuid(),requested_tenant_id,requested_reservation_id,'UNKNOWN_OUTCOME',requested_fingerprint);
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_reserve(text,varchar,varchar,varchar,varchar,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_mark_dispatched(text,uuid,varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_complete(text,uuid,varchar,bigint,varchar,varchar,jsonb) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_get_completed(text,varchar,varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_mark_unknown(text,uuid,varchar) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_reserve(text,varchar,varchar,varchar,varchar,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_mark_dispatched(text,uuid,varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_complete(text,uuid,varchar,bigint,varchar,varchar,jsonb) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_get_completed(text,varchar,varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_mark_unknown(text,uuid,varchar) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 096 is forward-only to preserve agentic operation idempotency and execution evidence.');
};
 AND
        (result_fingerprint IS NULL OR result_fingerprint ~ '^[a-f0-9]{64}
    CREATE FUNCTION public.rinovyx_agentic_engine_reserve(
      requested_tenant_id text,
      requested_operation_id varchar(200),
      requested_idempotency_key varchar(200),
      requested_operation varchar(40),
      requested_request_fingerprint varchar(64),
      requested_reservation_id uuid
    ) RETURNS TABLE(reservation_id uuid, replay boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
      matching_rows integer;
    BEGIN
      IF requested_tenant_id IS NULL OR
         current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_operation_id IS NULL OR length(trim(requested_operation_id)) NOT BETWEEN 1 AND 200 OR
         requested_idempotency_key IS NULL OR length(trim(requested_idempotency_key)) NOT BETWEEN 1 AND 200 OR
         requested_operation IS NULL OR requested_operation NOT IN ('marketing_draft','performance_report') OR
         requested_request_fingerprint IS NULL OR requested_request_fingerprint !~ '^[a-f0-9]{64}$' OR
         requested_reservation_id IS NULL THEN
        RAISE EXCEPTION 'Agentic operation reservation authorization or input invalid' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.rinovyx_agentic_engine_operations(
        reservation_id,tenant_id,operation_id,idempotency_key,operation,request_fingerprint
      ) VALUES (
        requested_reservation_id,requested_tenant_id,requested_operation_id,
        requested_idempotency_key,requested_operation,requested_request_fingerprint
      ) ON CONFLICT DO NOTHING;

      SELECT count(*) INTO matching_rows
        FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id
         AND (idempotency_key=requested_idempotency_key OR operation_id=requested_operation_id);
      IF matching_rows <> 1 THEN
        RAISE EXCEPTION 'Agentic operation idempotency or operation identifier conflict' USING ERRCODE = '23505';
      END IF;
      SELECT * INTO existing
        FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id
         AND (idempotency_key=requested_idempotency_key OR operation_id=requested_operation_id)
       FOR UPDATE;
      IF existing.idempotency_key <> requested_idempotency_key OR
         existing.operation_id <> requested_operation_id OR
         existing.operation <> requested_operation OR
         existing.request_fingerprint <> requested_request_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation idempotency or fingerprint conflict' USING ERRCODE = '23505';
      END IF;
      RETURN QUERY SELECT existing.reservation_id, existing.reservation_id <> requested_reservation_id;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_mark_dispatched(
      requested_tenant_id text, requested_reservation_id uuid, requested_fingerprint varchar(64)
    ) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Agentic dispatch authorization invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO existing FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND OR existing.request_fingerprint <> requested_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation not found or fingerprint mismatch' USING ERRCODE = 'P0002';
      END IF;
      IF existing.state = 'DISPATCHED' THEN RETURN false; END IF;
      IF existing.state <> 'RESERVED' THEN
        RAISE EXCEPTION 'Agentic operation is not dispatchable' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_agentic_engine_operations
         SET state='DISPATCHED',updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      RETURN true;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_complete(
      requested_tenant_id text,
      requested_reservation_id uuid,
      requested_fingerprint varchar(64),
      requested_usage_quantity bigint,
      requested_usage_unit varchar(16),
      requested_result_fingerprint varchar(64),
      requested_result jsonb
    ) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' OR
         requested_usage_quantity IS NULL OR requested_usage_quantity < 0 OR
         requested_usage_unit NOT IN ('operation','token','event') OR
         requested_result_fingerprint IS NULL OR requested_result_fingerprint !~ '^[a-f0-9]{64}$' OR
         requested_result IS NULL THEN
        RAISE EXCEPTION 'Agentic completion authorization or evidence invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO existing FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND OR existing.request_fingerprint <> requested_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation not found or fingerprint mismatch' USING ERRCODE = 'P0002';
      END IF;
      IF existing.state = 'COMPLETED' THEN
        IF existing.usage_quantity IS DISTINCT FROM requested_usage_quantity OR
           existing.usage_unit IS DISTINCT FROM requested_usage_unit OR
           existing.result_fingerprint IS DISTINCT FROM requested_result_fingerprint OR
           existing.result IS DISTINCT FROM requested_result THEN
          RAISE EXCEPTION 'Conflicting duplicate agentic completion' USING ERRCODE = '23505';
        END IF;
        RETURN;
      END IF;
      IF existing.state NOT IN ('DISPATCHED','UNKNOWN_OUTCOME') THEN
        RAISE EXCEPTION 'Agentic operation cannot complete from current state' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_agentic_engine_operations
         SET state='COMPLETED',usage_quantity=requested_usage_quantity,usage_unit=requested_usage_unit,
             result_fingerprint=requested_result_fingerprint,result=requested_result,updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_get_completed(
      requested_tenant_id text, requested_operation_id varchar(200), requested_fingerprint varchar(64)
    ) RETURNS TABLE(result jsonb, usage_quantity bigint, usage_unit varchar(16))
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Agentic result lookup authorization invalid' USING ERRCODE = '42501';
      END IF;
      RETURN QUERY
        SELECT operation.result,operation.usage_quantity,operation.usage_unit
          FROM public.rinovyx_agentic_engine_operations operation
         WHERE operation.tenant_id=requested_tenant_id
           AND operation.operation_id=requested_operation_id
           AND operation.request_fingerprint=requested_fingerprint
           AND operation.state='COMPLETED';
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_mark_unknown(
      requested_tenant_id text, requested_reservation_id uuid, requested_fingerprint varchar(64)
    ) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Agentic outcome authorization invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO existing FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND OR existing.request_fingerprint <> requested_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation not found or fingerprint mismatch' USING ERRCODE = 'P0002';
      END IF;
      IF existing.state = 'UNKNOWN_OUTCOME' THEN RETURN; END IF;
      IF existing.state NOT IN ('RESERVED','DISPATCHED') THEN
        RAISE EXCEPTION 'Agentic operation cannot enter unknown outcome' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_agentic_engine_operations
         SET state='UNKNOWN_OUTCOME',updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_reserve(text,varchar,varchar,varchar,varchar,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_mark_dispatched(text,uuid,varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_complete(text,uuid,varchar,bigint,varchar,varchar,jsonb) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_get_completed(text,varchar,varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_mark_unknown(text,uuid,varchar) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_reserve(text,varchar,varchar,varchar,varchar,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_mark_dispatched(text,uuid,varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_complete(text,uuid,varchar,bigint,varchar,varchar,jsonb) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_get_completed(text,varchar,varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_mark_unknown(text,uuid,varchar) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 096 is forward-only to preserve agentic operation idempotency and execution evidence.');
};
)
      ),
      CONSTRAINT rinovyx_agentic_event_usage CHECK (
        (usage_quantity IS NULL AND usage_unit IS NULL) OR
        (usage_quantity >= 0 AND usage_unit IN ('operation','token','event'))
      ),
      CONSTRAINT rinovyx_agentic_event_metadata CHECK (jsonb_typeof(metadata) = 'object')
    );
    CREATE INDEX rinovyx_agentic_operation_events_history_idx
      ON public.rinovyx_agentic_engine_operation_events(tenant_id,reservation_id,created_at);

    ALTER TABLE public.rinovyx_agentic_engine_operation_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_agentic_engine_operation_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_agentic_operation_events_tenant_scope
      ON public.rinovyx_agentic_engine_operation_events
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    CREATE FUNCTION public.reject_rinovyx_agentic_operation_event_mutation()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX agentic operation events are append-only'
        USING ERRCODE = '23514';
    END;
    $function$;
    CREATE TRIGGER rinovyx_agentic_operation_events_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_agentic_engine_operation_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_agentic_operation_event_mutation();

    REVOKE ALL ON public.rinovyx_agentic_engine_operation_events FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_agentic_operation_event_mutation() FROM PUBLIC, infinyx_app;

    REVOKE ALL ON public.rinovyx_agentic_engine_operations FROM PUBLIC, infinyx_app;

    CREATE FUNCTION public.rinovyx_agentic_engine_reserve(
      requested_tenant_id text,
      requested_operation_id varchar(200),
      requested_idempotency_key varchar(200),
      requested_operation varchar(40),
      requested_request_fingerprint varchar(64),
      requested_reservation_id uuid
    ) RETURNS TABLE(reservation_id uuid, replay boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
      matching_rows integer;
    BEGIN
      IF requested_tenant_id IS NULL OR
         current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_operation_id IS NULL OR length(trim(requested_operation_id)) NOT BETWEEN 1 AND 200 OR
         requested_idempotency_key IS NULL OR length(trim(requested_idempotency_key)) NOT BETWEEN 1 AND 200 OR
         requested_operation IS NULL OR requested_operation NOT IN ('marketing_draft','performance_report') OR
         requested_request_fingerprint IS NULL OR requested_request_fingerprint !~ '^[a-f0-9]{64}$' OR
         requested_reservation_id IS NULL THEN
        RAISE EXCEPTION 'Agentic operation reservation authorization or input invalid' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.rinovyx_agentic_engine_operations(
        reservation_id,tenant_id,operation_id,idempotency_key,operation,request_fingerprint
      ) VALUES (
        requested_reservation_id,requested_tenant_id,requested_operation_id,
        requested_idempotency_key,requested_operation,requested_request_fingerprint
      ) ON CONFLICT DO NOTHING;

      SELECT count(*) INTO matching_rows
        FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id
         AND (idempotency_key=requested_idempotency_key OR operation_id=requested_operation_id);
      IF matching_rows <> 1 THEN
        RAISE EXCEPTION 'Agentic operation idempotency or operation identifier conflict' USING ERRCODE = '23505';
      END IF;
      SELECT * INTO existing
        FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id
         AND (idempotency_key=requested_idempotency_key OR operation_id=requested_operation_id)
       FOR UPDATE;
      IF existing.idempotency_key <> requested_idempotency_key OR
         existing.operation_id <> requested_operation_id OR
         existing.operation <> requested_operation OR
         existing.request_fingerprint <> requested_request_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation idempotency or fingerprint conflict' USING ERRCODE = '23505';
      END IF;
      RETURN QUERY SELECT existing.reservation_id, existing.reservation_id <> requested_reservation_id;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_mark_dispatched(
      requested_tenant_id text, requested_reservation_id uuid, requested_fingerprint varchar(64)
    ) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Agentic dispatch authorization invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO existing FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND OR existing.request_fingerprint <> requested_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation not found or fingerprint mismatch' USING ERRCODE = 'P0002';
      END IF;
      IF existing.state = 'DISPATCHED' THEN RETURN false; END IF;
      IF existing.state <> 'RESERVED' THEN
        RAISE EXCEPTION 'Agentic operation is not dispatchable' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_agentic_engine_operations
         SET state='DISPATCHED',updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
      RETURN true;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_complete(
      requested_tenant_id text,
      requested_reservation_id uuid,
      requested_fingerprint varchar(64),
      requested_usage_quantity bigint,
      requested_usage_unit varchar(16),
      requested_result_fingerprint varchar(64),
      requested_result jsonb
    ) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' OR
         requested_usage_quantity IS NULL OR requested_usage_quantity < 0 OR
         requested_usage_unit NOT IN ('operation','token','event') OR
         requested_result_fingerprint IS NULL OR requested_result_fingerprint !~ '^[a-f0-9]{64}$' OR
         requested_result IS NULL THEN
        RAISE EXCEPTION 'Agentic completion authorization or evidence invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO existing FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND OR existing.request_fingerprint <> requested_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation not found or fingerprint mismatch' USING ERRCODE = 'P0002';
      END IF;
      IF existing.state = 'COMPLETED' THEN
        IF existing.usage_quantity IS DISTINCT FROM requested_usage_quantity OR
           existing.usage_unit IS DISTINCT FROM requested_usage_unit OR
           existing.result_fingerprint IS DISTINCT FROM requested_result_fingerprint OR
           existing.result IS DISTINCT FROM requested_result THEN
          RAISE EXCEPTION 'Conflicting duplicate agentic completion' USING ERRCODE = '23505';
        END IF;
        RETURN;
      END IF;
      IF existing.state NOT IN ('DISPATCHED','UNKNOWN_OUTCOME') THEN
        RAISE EXCEPTION 'Agentic operation cannot complete from current state' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_agentic_engine_operations
         SET state='COMPLETED',usage_quantity=requested_usage_quantity,usage_unit=requested_usage_unit,
             result_fingerprint=requested_result_fingerprint,result=requested_result,updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_get_completed(
      requested_tenant_id text, requested_operation_id varchar(200), requested_fingerprint varchar(64)
    ) RETURNS TABLE(result jsonb, usage_quantity bigint, usage_unit varchar(16))
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Agentic result lookup authorization invalid' USING ERRCODE = '42501';
      END IF;
      RETURN QUERY
        SELECT operation.result,operation.usage_quantity,operation.usage_unit
          FROM public.rinovyx_agentic_engine_operations operation
         WHERE operation.tenant_id=requested_tenant_id
           AND operation.operation_id=requested_operation_id
           AND operation.request_fingerprint=requested_fingerprint
           AND operation.state='COMPLETED';
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_engine_mark_unknown(
      requested_tenant_id text, requested_reservation_id uuid, requested_fingerprint varchar(64)
    ) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE existing public.rinovyx_agentic_engine_operations%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id', true), '') IS NULL OR
         requested_fingerprint IS NULL OR requested_fingerprint !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Agentic outcome authorization invalid' USING ERRCODE = '42501';
      END IF;
      SELECT * INTO existing FROM public.rinovyx_agentic_engine_operations
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id FOR UPDATE;
      IF NOT FOUND OR existing.request_fingerprint <> requested_fingerprint THEN
        RAISE EXCEPTION 'Agentic operation not found or fingerprint mismatch' USING ERRCODE = 'P0002';
      END IF;
      IF existing.state = 'UNKNOWN_OUTCOME' THEN RETURN; END IF;
      IF existing.state NOT IN ('RESERVED','DISPATCHED') THEN
        RAISE EXCEPTION 'Agentic operation cannot enter unknown outcome' USING ERRCODE = '55000';
      END IF;
      UPDATE public.rinovyx_agentic_engine_operations
         SET state='UNKNOWN_OUTCOME',updated_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND reservation_id=requested_reservation_id;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_reserve(text,varchar,varchar,varchar,varchar,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_mark_dispatched(text,uuid,varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_complete(text,uuid,varchar,bigint,varchar,varchar,jsonb) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_get_completed(text,varchar,varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_mark_unknown(text,uuid,varchar) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_reserve(text,varchar,varchar,varchar,varchar,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_mark_dispatched(text,uuid,varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_complete(text,uuid,varchar,bigint,varchar,varchar,jsonb) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_get_completed(text,varchar,varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_mark_unknown(text,uuid,varchar) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 096 is forward-only to preserve agentic operation idempotency and execution evidence.');
};
