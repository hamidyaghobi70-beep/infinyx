-- PostgreSQL integration checks for the Stage 4 audit schema.
-- Runs against an isolated CI database; fixed IDs are safe because each job gets a fresh database.

DO $schema_check$
BEGIN
  IF to_regclass('public.memory_audit_operations') IS NULL
     OR to_regclass('public.memory_audit_outcomes') IS NULL THEN
    RAISE EXCEPTION 'Stage 4 audit migration did not create the expected tables';
  END IF;
END $schema_check$;

-- Verify the dedicated runtime role has only the required table capabilities.
DO $schema_privileges$
BEGIN
  IF NOT has_table_privilege('infinyx_memory_audit_runtime', 'public.memory_audit_operations', 'SELECT')
     OR NOT has_table_privilege('infinyx_memory_audit_runtime', 'public.memory_audit_outcomes', 'SELECT') THEN
    RAISE EXCEPTION 'runtime role is missing required SELECT privileges';
  END IF;
  IF NOT has_function_privilege('infinyx_memory_audit_runtime',
       'public.infinyx_audit_record_decision(uuid,text,text,text,text,text,text,text,text,bytea,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('infinyx_memory_audit_runtime',
       'public.infinyx_audit_append_outcome(uuid,uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'runtime role is missing validated audit function EXECUTE privileges';
  END IF;
  IF has_table_privilege('infinyx_memory_audit_runtime', 'public.memory_audit_operations', 'UPDATE')
     OR has_table_privilege('infinyx_memory_audit_runtime', 'public.memory_audit_operations', 'DELETE')
     OR has_table_privilege('infinyx_memory_audit_runtime', 'public.memory_audit_operations', 'TRUNCATE')
     OR has_table_privilege('infinyx_memory_audit_runtime', 'public.memory_audit_operations', 'INSERT')
     OR has_table_privilege('infinyx_memory_audit_runtime', 'public.memory_audit_outcomes', 'UPDATE')
     OR has_table_privilege('infinyx_memory_audit_runtime', 'public.memory_audit_outcomes', 'DELETE')
     OR has_table_privilege('infinyx_memory_audit_runtime', 'public.memory_audit_outcomes', 'TRUNCATE')
     OR has_table_privilege('infinyx_memory_audit_runtime', 'public.memory_audit_outcomes', 'INSERT') THEN
    RAISE EXCEPTION 'runtime role unexpectedly has direct table write privileges';
  END IF;
END $schema_privileges$;

-- Model a dedicated non-superuser migration owner in CI. The workflow bootstrap
-- connection is an administrator, so transfer object ownership before testing
-- SECURITY DEFINER behavior under the restricted runtime LOGIN role.
CREATE ROLE infinyx_memory_audit_migrator NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE, CREATE ON SCHEMA public TO infinyx_memory_audit_migrator;
ALTER TABLE public.memory_audit_operations OWNER TO infinyx_memory_audit_migrator;
ALTER TABLE public.memory_audit_outcomes OWNER TO infinyx_memory_audit_migrator;
ALTER FUNCTION public.infinyx_audit_record_decision(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BYTEA, UUID
) OWNER TO infinyx_memory_audit_migrator;
ALTER FUNCTION public.infinyx_audit_append_outcome(UUID, UUID, TEXT, TEXT)
  OWNER TO infinyx_memory_audit_migrator;
REVOKE CREATE ON SCHEMA public FROM infinyx_memory_audit_migrator;

DO $function_owner_check$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_proc p
      JOIN pg_roles r ON r.oid = p.proowner
     WHERE p.oid IN (
       'public.infinyx_audit_record_decision(uuid,text,text,text,text,text,text,text,text,bytea,uuid)'::regprocedure,
       'public.infinyx_audit_append_outcome(uuid,uuid,text,text)'::regprocedure
     )
       AND (r.rolname <> 'infinyx_memory_audit_migrator' OR r.rolsuper)
  ) OR (
    SELECT count(*)
      FROM pg_proc p
     WHERE p.oid IN (
       'public.infinyx_audit_record_decision(uuid,text,text,text,text,text,text,text,text,bytea,uuid)'::regprocedure,
       'public.infinyx_audit_append_outcome(uuid,uuid,text,text)'::regprocedure
     )
  ) <> 2 THEN
    RAISE EXCEPTION 'SECURITY DEFINER functions must be owned by the non-superuser migration role';
  END IF;
END $function_owner_check$;

SET ROLE infinyx_memory_audit_runtime;
DO $runtime_enforcement$
BEGIN
  BEGIN
    INSERT INTO public.memory_audit_operations
      (operation_id, tenant_id, actor_id, module_id, operation, namespace, key,
       decision, reason, payload_hash)
    VALUES ('10000000-0000-4000-8000-000000000010', 'tenant-ci', 'actor-ci', 'module-ci',
      'write', 'profile', 'direct-insert', 'allow', 'policy-allowed', decode(repeat('c', 64), 'hex'));
    RAISE EXCEPTION 'runtime role unexpectedly inserted directly into audit operations';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.memory_audit_outcomes (operation_id, event_id, sequence, outcome)
    VALUES ('10000000-0000-4000-8000-000000000010',
      '20000000-0000-4000-8000-000000000010', 1, 'EFFECT_SUCCEEDED');
    RAISE EXCEPTION 'runtime role unexpectedly inserted directly into audit outcomes';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.memory_audit_operations SET reason = reason WHERE FALSE;
    RAISE EXCEPTION 'runtime role unexpectedly updated an audit operation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.memory_audit_outcomes WHERE FALSE;
    RAISE EXCEPTION 'runtime role unexpectedly deleted an audit outcome';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $runtime_enforcement$;

-- Runtime write succeeds through the narrow validated function.
SELECT * FROM public.infinyx_audit_record_decision(
  '10000000-0000-4000-8000-000000000010', 'tenant-ci', 'actor-ci', 'module-ci',
  'write', 'profile', 'function-write', 'allow', 'policy-allowed',
  decode(repeat('c', 64), 'hex'), '20000000-0000-4000-8000-000000000010'
);
SELECT * FROM public.infinyx_audit_append_outcome(
  '10000000-0000-4000-8000-000000000010',
  '20000000-0000-4000-8000-000000000011', 'EFFECT_SUCCEEDED', NULL
);
DO $function_transition_guard$
BEGIN
  BEGIN
    PERFORM * FROM public.infinyx_audit_append_outcome(
      '10000000-0000-4000-8000-000000000010',
      '20000000-0000-4000-8000-000000000012', 'EFFECT_FAILED', NULL
    );
    RAISE EXCEPTION 'database function accepted an outcome after a terminal success';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.infinyx_audit_record_decision(
      '10000000-0000-4000-8000-000000000020', 'bad' || chr(10) || 'tenant',
      'actor-ci', 'module-ci', 'write', 'profile', 'key', 'allow',
      'reason', decode(repeat('d', 64), 'hex'),
      '20000000-0000-4000-8000-000000000020'
    );
    RAISE EXCEPTION 'database function accepted control characters in an audit field';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $function_transition_guard$;
RESET ROLE;

DO $runtime_result$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.memory_audit_outcomes
     WHERE operation_id = '10000000-0000-4000-8000-000000000010'
       AND outcome = 'EFFECT_SUCCEEDED'
  ) THEN
    RAISE EXCEPTION 'validated runtime function did not persist the outcome';
  END IF;
END $runtime_result$;
-- Decision row and its initial outcome are committed atomically by the adapter.
BEGIN;
INSERT INTO memory_audit_operations
  (operation_id, tenant_id, actor_id, module_id, operation, namespace, key, decision, reason, payload_hash)
VALUES
  ('10000000-0000-4000-8000-000000000001', 'tenant-ci', 'actor-ci', 'module-ci',
   'write', 'profile', 'display-name', 'allow', 'policy-allowed', decode(repeat('a', 64), 'hex'));
INSERT INTO memory_audit_outcomes (operation_id, event_id, sequence, outcome)
VALUES ('10000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000001', 1, 'DECISION_RECORDED');
COMMIT;

-- Idempotent operation identity: a duplicate key cannot create a second operation.
INSERT INTO memory_audit_operations
  (operation_id, tenant_id, actor_id, module_id, operation, namespace, key, decision, reason, payload_hash)
VALUES
  ('10000000-0000-4000-8000-000000000001', 'tenant-ci', 'actor-ci', 'module-ci',
   'write', 'profile', 'display-name', 'allow', 'policy-allowed', decode(repeat('a', 64), 'hex'))
ON CONFLICT (operation_id) DO NOTHING;

DO $schema_check$
BEGIN
  IF (SELECT count(*) FROM memory_audit_operations
      WHERE operation_id = '10000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'operation_id uniqueness/idempotent insert check failed';
  END IF;
  IF (SELECT count(*) FROM memory_audit_outcomes
      WHERE operation_id = '10000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'initial decision outcome was not retained exactly once';
  END IF;
END $schema_check$;

-- Outcome identity and per-operation sequence are independently unique.
INSERT INTO memory_audit_outcomes (operation_id, event_id, sequence, outcome)
VALUES ('10000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000002', 2, 'EFFECT_SUCCEEDED');

DO $schema_check$
BEGIN
  BEGIN
    INSERT INTO memory_audit_outcomes (operation_id, event_id, sequence, outcome)
    VALUES ('10000000-0000-4000-8000-000000000001',
            '20000000-0000-4000-8000-000000000003', 2, 'EFFECT_FAILED');
    RAISE EXCEPTION 'duplicate per-operation sequence unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO memory_audit_outcomes (operation_id, event_id, sequence, outcome)
    VALUES ('10000000-0000-4000-8000-000000000001',
            '20000000-0000-4000-8000-000000000002', 3, 'EFFECT_FAILED');
    RAISE EXCEPTION 'duplicate event_id unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END $schema_check$;

-- A transaction that loses its connection/rolls back must leave no partial row.
BEGIN;
INSERT INTO memory_audit_operations
  (operation_id, tenant_id, actor_id, module_id, operation, namespace, key, decision, reason, payload_hash)
VALUES
  ('10000000-0000-4000-8000-000000000099', 'tenant-ci', 'actor-ci', 'module-ci',
   'write', 'profile', 'rollback-check', 'allow', 'policy-allowed', decode(repeat('b', 64), 'hex'));
ROLLBACK;

DO $schema_check$
BEGIN
  IF EXISTS (SELECT 1 FROM memory_audit_operations
             WHERE operation_id = '10000000-0000-4000-8000-000000000099') THEN
    RAISE EXCEPTION 'rollback left a partial operation row';
  END IF;
END $schema_check$;

-- Foreign-key integrity rejects outcomes without an operation.
DO $schema_check$
BEGIN
  BEGIN
    INSERT INTO memory_audit_outcomes (operation_id, event_id, sequence, outcome)
    VALUES ('10000000-0000-4000-8000-000000000098',
            '20000000-0000-4000-8000-000000000098', 1, 'DECISION_RECORDED');
    RAISE EXCEPTION 'orphan outcome unexpectedly succeeded';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
END $schema_check$;

SELECT 'Stage 4 PostgreSQL schema integration checks passed' AS result;


-- Create a disposable LOGIN role for adapter-level least-privilege integration tests.
-- This role exists only in the ephemeral CI PostgreSQL service.
CREATE ROLE infinyx_memory_audit_ci LOGIN INHERIT
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD 'infinyx_runtime_ci_only';
GRANT infinyx_memory_audit_runtime TO infinyx_memory_audit_ci;
