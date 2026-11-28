-- Executed using a fresh TCP connection authenticated as the real runtime LOGIN.
DO $runtime_identity$
DECLARE v_login_oid OID; v_group_oid OID; v_memberships INTEGER; v_group_parent_memberships INTEGER; v_owner TEXT; v_secure BOOLEAN; v_public_execute BOOLEAN;
BEGIN
 IF session_user <> 'infinyx_stage4_runtime' OR current_user <> 'infinyx_stage4_runtime' THEN RAISE EXCEPTION 'expected actual runtime login; session_user=%, current_user=%',session_user,current_user; END IF;
 SELECT oid INTO v_login_oid FROM pg_catalog.pg_roles WHERE rolname=session_user AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls;
 IF v_login_oid IS NULL THEN RAISE EXCEPTION 'runtime login missing or elevated'; END IF;
 SELECT oid INTO v_group_oid FROM pg_catalog.pg_roles WHERE rolname='infinyx_memory_audit_runtime' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls;
 IF v_group_oid IS NULL OR NOT pg_catalog.pg_has_role(session_user,'infinyx_memory_audit_runtime','USAGE') THEN RAISE EXCEPTION 'runtime login does not inherit restricted runtime group'; END IF;
 SELECT count(*) INTO v_memberships FROM pg_catalog.pg_auth_members WHERE member=v_login_oid;
 SELECT count(*) INTO v_group_parent_memberships FROM pg_catalog.pg_auth_members WHERE member=v_group_oid;
 IF v_memberships <> 1 OR v_group_parent_memberships <> 0 THEN RAISE EXCEPTION 'unexpected role memberships: login %, group %',v_memberships,v_group_parent_memberships; END IF;
 IF has_schema_privilege(session_user,'public','CREATE') THEN RAISE EXCEPTION 'runtime has CREATE on public'; END IF;
 IF NOT has_table_privilege(session_user,'public.memory_audit_operations','SELECT') OR NOT has_table_privilege(session_user,'public.memory_audit_outcomes','SELECT') THEN RAISE EXCEPTION 'runtime missing SELECT'; END IF;
 IF has_table_privilege(session_user,'public.memory_audit_operations','INSERT') OR has_table_privilege(session_user,'public.memory_audit_operations','UPDATE') OR has_table_privilege(session_user,'public.memory_audit_operations','DELETE') OR has_table_privilege(session_user,'public.memory_audit_operations','TRUNCATE') OR has_table_privilege(session_user,'public.memory_audit_outcomes','INSERT') OR has_table_privilege(session_user,'public.memory_audit_outcomes','UPDATE') OR has_table_privilege(session_user,'public.memory_audit_outcomes','DELETE') OR has_table_privilege(session_user,'public.memory_audit_outcomes','TRUNCATE') THEN RAISE EXCEPTION 'runtime has direct table writes'; END IF;
 SELECT owner.rolname,p.prosecdef,EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE')
 INTO v_owner,v_secure,v_public_execute FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles owner ON owner.oid=p.proowner
 WHERE p.oid='public.infinyx_audit_record_decision(uuid,text,text,text,text,text,text,text,text,bytea,uuid)'::regprocedure;
 IF v_owner <> 'infinyx_stage4_migrator' OR NOT v_secure OR v_public_execute THEN RAISE EXCEPTION 'decision function owner/security/public ACL invariant failed'; END IF;
 SELECT owner.rolname,p.prosecdef,EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE')
 INTO v_owner,v_secure,v_public_execute FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles owner ON owner.oid=p.proowner
 WHERE p.oid='public.infinyx_audit_append_outcome(uuid,uuid,text,text)'::regprocedure;
 IF v_owner <> 'infinyx_stage4_migrator' OR NOT v_secure OR v_public_execute THEN RAISE EXCEPTION 'outcome function owner/security/public ACL invariant failed'; END IF;
 IF NOT has_function_privilege(session_user,'public.infinyx_audit_record_decision(uuid,text,text,text,text,text,text,text,text,bytea,uuid)','EXECUTE') OR NOT has_function_privilege(session_user,'public.infinyx_audit_append_outcome(uuid,uuid,text,text)','EXECUTE') THEN RAISE EXCEPTION 'runtime missing function EXECUTE'; END IF;
END;
$runtime_identity$;
DO $runtime_denials$
BEGIN
 BEGIN
  INSERT INTO public.memory_audit_operations(operation_id,tenant_id,actor_id,module_id,operation,namespace,key,decision,reason,payload_hash)
  VALUES ('40000000-0000-4000-8000-000000000001','tenant-ci','actor-ci','module-ci','write','profile','direct-insert','allow','policy-allowed',decode(repeat('e',64),'hex'));
  RAISE EXCEPTION 'runtime LOGIN unexpectedly inserted directly';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  UPDATE public.memory_audit_operations SET reason=reason WHERE FALSE;
  RAISE EXCEPTION 'runtime LOGIN unexpectedly updated directly';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  DELETE FROM public.memory_audit_outcomes WHERE FALSE;
  RAISE EXCEPTION 'runtime LOGIN unexpectedly deleted directly';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END;
$runtime_denials$;
SELECT * FROM public.infinyx_audit_record_decision('40000000-0000-4000-8000-000000000001','tenant-ci','actor-ci','module-ci','write','profile','runtime-login-function-write','allow','policy-allowed',decode(repeat('e',64),'hex'),'50000000-0000-4000-8000-000000000001');
SELECT * FROM public.infinyx_audit_append_outcome('40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002','EFFECT_SUCCEEDED',NULL);
DO $runtime_success$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.memory_audit_outcomes WHERE operation_id='40000000-0000-4000-8000-000000000001' AND outcome='EFFECT_SUCCEEDED') THEN RAISE EXCEPTION 'runtime LOGIN could not read function-written outcome'; END IF;
END;
$runtime_success$;
SELECT 'Stage 4 actual runtime LOGIN privilege checks passed' AS result;
