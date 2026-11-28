-- Stage 4 append-only memory audit schema.
-- Migration must run as a provisioned, restricted, non-superuser owner.
DO $migration_preflight$
DECLARE v_role pg_catalog.pg_roles%ROWTYPE;
BEGIN
 IF current_user <> 'infinyx_stage4_migrator' THEN RAISE EXCEPTION 'migration must run as infinyx_stage4_migrator, got %',current_user; END IF;
 SELECT * INTO v_role FROM pg_catalog.pg_roles WHERE rolname=current_user;
 IF NOT FOUND OR v_role.rolsuper OR v_role.rolcreatedb OR v_role.rolcreaterole OR v_role.rolreplication OR v_role.rolbypassrls THEN RAISE EXCEPTION 'migration role has prohibited elevated attributes'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_memory_audit_runtime' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls) THEN RAISE EXCEPTION 'restricted NOLOGIN runtime group must be provisioned first'; END IF;
 IF NOT has_schema_privilege(current_user,'public','CREATE') OR NOT has_schema_privilege(current_user,'public','USAGE') THEN RAISE EXCEPTION 'migration role requires CREATE and USAGE on public schema'; END IF;
END;
$migration_preflight$;

CREATE TABLE IF NOT EXISTS public.memory_audit_operations (
  operation_id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  module_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('read', 'write', 'delete')),
  namespace TEXT NOT NULL,
  key TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny')),
  reason TEXT NOT NULL,
  payload_hash BYTEA NOT NULL CHECK (octet_length(payload_hash) = 32),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS public.memory_audit_outcomes (
  operation_id UUID NOT NULL REFERENCES public.memory_audit_operations(operation_id),
  event_id UUID NOT NULL UNIQUE,
  sequence BIGINT NOT NULL CHECK (sequence > 0),
  outcome TEXT NOT NULL CHECK (outcome IN ('DECISION_RECORDED', 'EFFECT_SUCCEEDED', 'EFFECT_FAILED', 'UNRESOLVED')),
  details_code TEXT NULL CHECK (details_code IS NULL OR length(details_code) <= 96),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (operation_id, sequence)
);

CREATE INDEX IF NOT EXISTS memory_audit_operations_recorded_at_idx
  ON public.memory_audit_operations (recorded_at, operation_id);
CREATE INDEX IF NOT EXISTS memory_audit_unresolved_idx
  ON public.memory_audit_outcomes (operation_id, sequence DESC);

ALTER TABLE public.memory_audit_operations OWNER TO infinyx_stage4_migrator;
ALTER TABLE public.memory_audit_outcomes OWNER TO infinyx_stage4_migrator;

-- Record a decision and its first lifecycle event atomically. Duplicate operation
-- IDs are accepted only when every immutable request field matches exactly.
CREATE OR REPLACE FUNCTION public.infinyx_audit_record_decision(
  p_operation_id UUID,
  p_tenant_id TEXT,
  p_actor_id TEXT,
  p_module_id TEXT,
  p_operation TEXT,
  p_namespace TEXT,
  p_key TEXT,
  p_decision TEXT,
  p_reason TEXT,
  p_payload_hash BYTEA,
  p_event_id UUID
) RETURNS TABLE(operation_id UUID, recorded_at TIMESTAMPTZ, duplicate BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_row public.memory_audit_operations%ROWTYPE;
  v_duplicate BOOLEAN := FALSE;
BEGIN
  IF p_operation_id IS NULL OR p_event_id IS NULL
     OR p_tenant_id IS NULL OR p_tenant_id = '' OR length(p_tenant_id) > 512
     OR p_actor_id IS NULL OR p_actor_id = '' OR length(p_actor_id) > 512
     OR p_module_id IS NULL OR p_module_id = '' OR length(p_module_id) > 512
     OR p_operation IS NULL OR p_operation NOT IN ('read', 'write', 'delete')
     OR p_namespace IS NULL OR p_namespace = '' OR length(p_namespace) > 512
     OR p_key IS NULL OR p_key = '' OR length(p_key) > 512
     OR p_decision IS NULL OR p_decision NOT IN ('allow', 'deny')
     OR p_reason IS NULL OR p_reason = '' OR length(p_reason) > 512
     OR p_tenant_id ~ '[[:cntrl:]]' OR p_actor_id ~ '[[:cntrl:]]'
     OR p_module_id ~ '[[:cntrl:]]' OR p_namespace ~ '[[:cntrl:]]'
     OR p_key ~ '[[:cntrl:]]' OR p_reason ~ '[[:cntrl:]]'
     OR p_payload_hash IS NULL OR octet_length(p_payload_hash) <> 32 THEN
    RAISE EXCEPTION 'invalid audit decision input' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.memory_audit_operations
    (operation_id, tenant_id, actor_id, module_id, operation, namespace, key,
     decision, reason, payload_hash)
  VALUES
    (p_operation_id, p_tenant_id, p_actor_id, p_module_id, p_operation, p_namespace,
     p_key, p_decision, p_reason, p_payload_hash)
  ON CONFLICT ON CONSTRAINT memory_audit_operations_pkey DO NOTHING
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    v_duplicate := TRUE;
    SELECT * INTO v_row
      FROM public.memory_audit_operations
     WHERE public.memory_audit_operations.operation_id = p_operation_id
     FOR UPDATE;
    IF NOT FOUND
       OR v_row.tenant_id IS DISTINCT FROM p_tenant_id
       OR v_row.actor_id IS DISTINCT FROM p_actor_id
       OR v_row.module_id IS DISTINCT FROM p_module_id
       OR v_row.operation IS DISTINCT FROM p_operation
       OR v_row.namespace IS DISTINCT FROM p_namespace
       OR v_row.key IS DISTINCT FROM p_key
       OR v_row.decision IS DISTINCT FROM p_decision
       OR v_row.reason IS DISTINCT FROM p_reason
       OR v_row.payload_hash IS DISTINCT FROM p_payload_hash THEN
      RAISE EXCEPTION 'audit operation ID conflicts with immutable payload'
        USING ERRCODE = '23505';
    END IF;
  ELSE
    INSERT INTO public.memory_audit_outcomes
      (operation_id, event_id, sequence, outcome)
    VALUES (p_operation_id, p_event_id, 1, 'DECISION_RECORDED');
  END IF;

  RETURN QUERY SELECT v_row.operation_id, v_row.recorded_at, v_duplicate;
END;
$function$;

-- Serialize each operation's lifecycle and enforce event idempotency and the
-- allowed transition graph at the database boundary, not just in TypeScript.
CREATE OR REPLACE FUNCTION public.infinyx_audit_append_outcome(
  p_operation_id UUID,
  p_event_id UUID,
  p_outcome TEXT,
  p_details_code TEXT DEFAULT NULL
) RETURNS TABLE(operation_id UUID, event_id UUID, sequence BIGINT,
                 recorded_at TIMESTAMPTZ, duplicate BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_parent public.memory_audit_operations%ROWTYPE;
  v_prior public.memory_audit_outcomes%ROWTYPE;
  v_latest TEXT;
  v_sequence BIGINT;
  v_duplicate BOOLEAN := FALSE;
BEGIN
  IF p_operation_id IS NULL OR p_event_id IS NULL
     OR p_outcome IS NULL OR p_outcome NOT IN ('EFFECT_SUCCEEDED', 'EFFECT_FAILED', 'UNRESOLVED')
     OR (p_details_code IS NOT NULL AND
         (length(p_details_code) > 96 OR p_details_code !~ '^[A-Z0-9_.-]+$')) THEN
    RAISE EXCEPTION 'invalid audit outcome input' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_parent
    FROM public.memory_audit_operations
   WHERE public.memory_audit_operations.operation_id = p_operation_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown audit operation' USING ERRCODE = '23503';
  END IF;
  IF v_parent.decision <> 'allow' THEN
    RAISE EXCEPTION 'denied operation cannot have a memory-effect outcome' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_prior
    FROM public.memory_audit_outcomes
   WHERE public.memory_audit_outcomes.event_id = p_event_id;
  IF FOUND THEN
    IF v_prior.operation_id IS DISTINCT FROM p_operation_id
       OR v_prior.outcome IS DISTINCT FROM p_outcome
       OR v_prior.details_code IS DISTINCT FROM p_details_code THEN
      RAISE EXCEPTION 'audit event ID conflicts with immutable outcome' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT v_prior.operation_id, v_prior.event_id, v_prior.sequence,
                        v_prior.recorded_at, TRUE;
    RETURN;
  END IF;

  SELECT o.outcome, o.sequence INTO v_latest, v_sequence
    FROM public.memory_audit_outcomes AS o
   WHERE o.operation_id = p_operation_id
   ORDER BY o.sequence DESC LIMIT 1;

  IF NOT FOUND OR v_latest NOT IN ('DECISION_RECORDED', 'UNRESOLVED') THEN
    RAISE EXCEPTION 'invalid audit outcome transition' USING ERRCODE = '23514';
  END IF;

  v_sequence := v_sequence + 1;
  INSERT INTO public.memory_audit_outcomes
    (operation_id, event_id, sequence, outcome, details_code)
  VALUES (p_operation_id, p_event_id, v_sequence, p_outcome, p_details_code)
  RETURNING * INTO v_prior;

  RETURN QUERY SELECT v_prior.operation_id, v_prior.event_id, v_prior.sequence,
                      v_prior.recorded_at, FALSE;
END;
$function$;

ALTER FUNCTION public.infinyx_audit_record_decision(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BYTEA, UUID) OWNER TO infinyx_stage4_migrator;
ALTER FUNCTION public.infinyx_audit_append_outcome(UUID, UUID, TEXT, TEXT) OWNER TO infinyx_stage4_migrator;

-- Runtime can read audit facts but cannot write tables directly. Writes must pass
-- through the validated database functions above.
REVOKE ALL PRIVILEGES ON TABLE public.memory_audit_operations FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public.memory_audit_outcomes FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO infinyx_memory_audit_runtime;
GRANT SELECT ON TABLE public.memory_audit_operations TO infinyx_memory_audit_runtime;
GRANT SELECT ON TABLE public.memory_audit_outcomes TO infinyx_memory_audit_runtime;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.memory_audit_operations, public.memory_audit_outcomes
  FROM infinyx_memory_audit_runtime;

REVOKE ALL ON FUNCTION public.infinyx_audit_record_decision(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BYTEA, UUID
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.infinyx_audit_append_outcome(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.infinyx_audit_record_decision(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BYTEA, UUID
) TO infinyx_memory_audit_runtime;
GRANT EXECUTE ON FUNCTION public.infinyx_audit_append_outcome(UUID, UUID, TEXT, TEXT)
  TO infinyx_memory_audit_runtime;
