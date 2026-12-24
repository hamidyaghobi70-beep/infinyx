exports.shorthands = undefined;

/**
 * Adds a provider-neutral, manually reviewed seller identity proof.
 * Raw identity documents and national identifiers are never stored here.
 * The review reference is an opaque UUID and evidence is represented only by
 * a one-way digest of an independently retained case record.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regclass('public.rinovyx_seller_identity_verifications') IS NOT NULL
       OR to_regprocedure('public.platform_record_seller_identity_verification(uuid,text,uuid,text,text,text)') IS NOT NULL
       OR to_regprocedure('public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz)') IS NOT NULL THEN
      RAISE EXCEPTION 'Seller identity verification objects already exist; refusing unknown schema';
    END IF;
    IF to_regclass('public.rinovyx_store_deposit_terms_acceptances') IS NULL
       OR to_regclass('public.platform_staff_accounts') IS NULL
       OR to_regclass('public.platform_role_permissions') IS NULL
       OR to_regclass('public.security_audit_events') IS NULL
       OR to_regclass('public.tenant_memberships') IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_roles
          WHERE rolname='infinyx_app' AND NOT rolcanlogin AND NOT rolsuper
            AND NOT rolbypassrls AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
       )
       OR NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_roles
          WHERE rolname='infinyx_platform_finance_executor' AND NOT rolcanlogin AND NOT rolsuper
            AND rolbypassrls AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
       ) THEN
      RAISE EXCEPTION 'Seller identity verification prerequisites are missing';
    END IF;
  END;
  $preflight$;

  CREATE TABLE public.rinovyx_seller_identity_verifications (
    verification_ref varchar(128) PRIMARY KEY,
    tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    seller_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    verified_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    verification_method varchar(32) NOT NULL
      CHECK (verification_method IN ('manual_document_review','approved_external_provider')),
    evidence_reference_digest varchar(64) NOT NULL
      CHECK (evidence_reference_digest ~ '^[a-f0-9]{64}$'),
    verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_seller_identity_verification_ref_shape
      CHECK (verification_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
    CONSTRAINT rinovyx_seller_identity_verification_actor_separation
      CHECK (seller_user_id <> verified_by_user_id),
    CONSTRAINT rinovyx_seller_identity_verification_tenant_ref_unique
      UNIQUE (tenant_id, verification_ref),
    CONSTRAINT rinovyx_seller_identity_verification_tenant_user_ref_unique
      UNIQUE (tenant_id, seller_user_id, verification_ref)
  );

  ALTER TABLE public.rinovyx_seller_identity_verifications ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_seller_identity_verifications FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_seller_identity_verifications FROM PUBLIC, infinyx_app;
  GRANT SELECT ON public.rinovyx_seller_identity_verifications TO infinyx_app;
  GRANT SELECT ON public.tenant_memberships TO infinyx_platform_finance_executor;
  GRANT INSERT (verification_ref,tenant_id,seller_user_id,verified_by_user_id,
    verification_method,evidence_reference_digest,verified_at)
    ON public.rinovyx_seller_identity_verifications TO infinyx_platform_finance_executor;
  GRANT INSERT (acceptance_id,tenant_id,accepted_by_user_id,contract_version,
    contract_snapshot,contract_sha256,accepted_rate_policy_version,
    accepted_rate_terms_digest,verified_phone_sha256,otp_event_id,
    identity_verification_ref,identity_verified_at,phone_verified_at)
    ON public.rinovyx_store_deposit_terms_acceptances TO infinyx_platform_finance_executor;
  GRANT SELECT (event_id,tenant_id,user_id,phone_fingerprint,purpose,
    delivery_status,verified_at,consumed_at,superseded_at)
    ON public.rinovyx_phone_otp_challenges TO infinyx_platform_finance_executor;

  CREATE POLICY rinovyx_seller_identity_verification_tenant_read
    ON public.rinovyx_seller_identity_verifications FOR SELECT TO infinyx_app
    USING (tenant_id=current_setting('app.tenant_id',true)
       AND seller_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);

  CREATE FUNCTION public.reject_rinovyx_seller_identity_verification_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'Seller identity verification evidence is immutable' USING ERRCODE='23514';
  END;
  $function$;

  CREATE TRIGGER rinovyx_seller_identity_verifications_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_seller_identity_verifications
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_seller_identity_verification_mutation();

  REVOKE ALL ON FUNCTION public.reject_rinovyx_seller_identity_verification_mutation() FROM PUBLIC;

  ALTER TABLE public.rinovyx_store_deposit_terms_acceptances
    ADD CONSTRAINT rinovyx_deposit_acceptance_identity_verification_fk
    FOREIGN KEY (tenant_id, accepted_by_user_id, identity_verification_ref)
    REFERENCES public.rinovyx_seller_identity_verifications
      (tenant_id, seller_user_id, verification_ref)
    ON DELETE RESTRICT;

  CREATE OR REPLACE FUNCTION public.validate_rinovyx_store_deposit_terms_acceptance()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    policy_digest text;
    canonical_contract record;
    current_contract_version text;
    identity_proof record;
  BEGIN
    NEW.accepted_at := clock_timestamp();
    IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id
       OR current_setting('app.user_id', true) IS DISTINCT FROM NEW.accepted_by_user_id::text THEN
      RAISE EXCEPTION 'Seller deposit terms acceptance identity context mismatch' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.tenant_memberships membership
       WHERE membership.tenant_id = NEW.tenant_id
         AND membership.internal_user_id = NEW.accepted_by_user_id
         AND membership.status = 'active'
         AND membership.role IN ('owner', 'admin')
    ) THEN
      RAISE EXCEPTION 'Only an active seller owner or admin may accept deposit terms' USING ERRCODE = '42501';
    END IF;

    SELECT verification_ref, verified_at
      INTO identity_proof
      FROM public.rinovyx_seller_identity_verifications
     WHERE tenant_id=NEW.tenant_id
       AND seller_user_id=NEW.accepted_by_user_id
       AND verification_ref=NEW.identity_verification_ref;
    IF NOT FOUND OR identity_proof.verified_at IS DISTINCT FROM NEW.identity_verified_at
       OR identity_proof.verified_at > NEW.accepted_at THEN
      RAISE EXCEPTION 'Seller deposit terms require an independently reviewed identity proof' USING ERRCODE = '23514';
    END IF;

    SELECT contract_version INTO current_contract_version
      FROM public.rinovyx_deposit_contract_versions
     WHERE active_from <= NEW.accepted_at
     ORDER BY active_from DESC LIMIT 1;
    SELECT contract_snapshot, contract_sha256 INTO canonical_contract
      FROM public.rinovyx_deposit_contract_versions
     WHERE contract_version = NEW.contract_version;
    IF current_contract_version IS NULL
       OR current_contract_version IS DISTINCT FROM NEW.contract_version
       OR canonical_contract.contract_snapshot IS DISTINCT FROM NEW.contract_snapshot
       OR canonical_contract.contract_sha256 IS DISTINCT FROM NEW.contract_sha256 THEN
      RAISE EXCEPTION 'Seller acceptance must archive the currently published exact contract text and digest' USING ERRCODE = '23514';
    END IF;

    SELECT terms_digest INTO policy_digest
      FROM public.rinovyx_commission_policy_versions
     WHERE policy_version = NEW.accepted_rate_policy_version;
    IF policy_digest IS NULL OR policy_digest IS DISTINCT FROM NEW.accepted_rate_terms_digest
       OR NOT EXISTS (
         SELECT 1 FROM public.rinovyx_store_commission_policy_acceptances accepted
          WHERE accepted.tenant_id = NEW.tenant_id
            AND accepted.policy_version = NEW.accepted_rate_policy_version
            AND accepted.presented_terms_digest = policy_digest
       ) THEN
      RAISE EXCEPTION 'Seller must separately accept the exact commission schedule before accepting deposit terms' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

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
         'platform.access.manage',
         'platform.security.audit.read',
         'platform.customer.case.read',
         'platform.purchase.notification.read',
         'platform.finance.refund.complete',
         'platform.seller.identity.verify'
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

  INSERT INTO public.platform_roles(role_key,description)
  VALUES ('platform_identity_verifier','May record independently reviewed seller identity evidence');

  INSERT INTO public.platform_role_permissions(role_key,permission_key)
  VALUES ('platform_identity_verifier','platform.seller.identity.verify');

  CREATE FUNCTION public.platform_record_seller_identity_verification(
    p_actor_user_id uuid,
    p_tenant_id text,
    p_seller_user_id uuid,
    p_verification_ref text,
    p_verification_method text,
    p_evidence_reference_digest text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE verified_time timestamptz;
  BEGIN
    IF p_actor_user_id IS NULL OR p_tenant_id IS NULL
       OR p_seller_user_id IS NULL OR p_verification_ref IS NULL
       OR p_verification_method IS NULL OR p_evidence_reference_digest IS NULL
       OR NULLIF(current_setting('app.user_id',true),'')::uuid IS DISTINCT FROM p_actor_user_id
       OR length(p_tenant_id) NOT BETWEEN 1 AND 256
       OR p_seller_user_id IS NULL OR p_actor_user_id=p_seller_user_id
       OR p_verification_ref !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       OR p_verification_method NOT IN ('manual_document_review','approved_external_provider')
       OR p_evidence_reference_digest !~ '^[a-f0-9]{64}$'
       OR NOT EXISTS (
         SELECT 1
           FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission
             ON permission.role_key=assignment.role_key
          WHERE staff.user_id=p_actor_user_id
            AND staff.status='active'
            AND permission.permission_key='platform.seller.identity.verify'
       )
       OR NOT EXISTS (
         SELECT 1 FROM public.user_account_security account
          WHERE account.user_id=p_actor_user_id AND account.status='active'
       )
       OR NOT EXISTS (
         SELECT 1 FROM public.tenant_memberships membership
          WHERE membership.tenant_id=p_tenant_id
            AND membership.internal_user_id=p_seller_user_id
            AND membership.status='active'
            AND membership.role IN ('owner','admin')
       ) THEN
      RAISE EXCEPTION 'Seller identity verification authorization or evidence is invalid' USING ERRCODE='42501';
    END IF;

    verified_time := clock_timestamp();
    INSERT INTO public.rinovyx_seller_identity_verifications
      (verification_ref,tenant_id,seller_user_id,verified_by_user_id,
       verification_method,evidence_reference_digest,verified_at)
    VALUES
      (p_verification_ref,p_tenant_id,p_seller_user_id,p_actor_user_id,
       p_verification_method,p_evidence_reference_digest,verified_time);

    INSERT INTO public.security_audit_events
      (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
       resource_type,resource_id,reason_code,occurred_at)
    VALUES
      (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
       p_actor_user_id,p_tenant_id,'rinovyx.seller_identity_verification',
       p_verification_ref,'manual_or_provider_identity_review',verified_time);

    RETURN jsonb_build_object('kind','verified','verificationRef',p_verification_ref,
                              'verifiedAt',verified_time);
  END;
  $function$;

  GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.platform_record_seller_identity_verification(uuid,text,uuid,text,text,text)
    OWNER TO infinyx_platform_finance_executor;
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;
  CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
    p_actor_user_id uuid,
    p_permission text,
    p_reason_code text
  ) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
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
         'platform.finance.refund.complete',
         'platform.seller.identity.verify',
         'platform.access.manage',
         'platform.security.audit.read',
         'platform.customer.case.read',
         'platform.purchase.notification.read'
       )
       OR p_reason_code NOT IN ('account_inactive', 'permission_missing', 'policy_rejected') THEN
      RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.security_audit_events
      (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
       resource_type,resource_id,reason_code,occurred_at)
    VALUES
      (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
       p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
  END;
  $function$;

  ALTER FUNCTION public.platform_record_authorization_denial(uuid,text,text)
    OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.platform_record_authorization_denial(uuid,text,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_record_authorization_denial(uuid,text,text) TO infinyx_app;

  ALTER FUNCTION public.platform_record_seller_identity_verification(uuid,text,uuid,text,text,text)
    OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.platform_record_seller_identity_verification(uuid,text,uuid,text,text,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_record_seller_identity_verification(uuid,text,uuid,text,text,text) TO infinyx_app;
  CREATE FUNCTION public.rinovyx_accept_store_deposit_terms(
    p_actor_user_id uuid,
    p_tenant_id text,
    p_acceptance_id uuid,
    p_contract_version text,
    p_contract_snapshot text,
    p_contract_sha256 text,
    p_policy_version text,
    p_policy_digest text,
    p_phone_fingerprint text,
    p_otp_event_id text,
    p_identity_verification_ref text,
    p_identity_verified_at timestamptz,
    p_phone_verified_at timestamptz
  ) RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  BEGIN
    IF p_actor_user_id IS NULL OR p_tenant_id IS NULL OR p_acceptance_id IS NULL
       OR p_contract_version IS NULL OR p_contract_snapshot IS NULL
       OR p_contract_sha256 IS NULL OR p_policy_version IS NULL
       OR p_policy_digest IS NULL OR p_phone_fingerprint IS NULL
       OR p_otp_event_id IS NULL OR p_identity_verification_ref IS NULL
       OR p_identity_verified_at IS NULL OR p_phone_verified_at IS NULL
       OR NULLIF(current_setting('app.tenant_id',true),'') IS DISTINCT FROM p_tenant_id
       OR NULLIF(current_setting('app.user_id',true),'')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_otp_event_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}
      (acceptance_id,tenant_id,accepted_by_user_id,contract_version,
       contract_snapshot,contract_sha256,accepted_rate_policy_version,
       accepted_rate_terms_digest,verified_phone_sha256,otp_event_id,
       identity_verification_ref,identity_verified_at,phone_verified_at)
    VALUES
      (p_acceptance_id,p_tenant_id,p_actor_user_id,p_contract_version,
       p_contract_snapshot,p_contract_sha256,p_policy_version,p_policy_digest,
       p_phone_fingerprint,p_otp_event_id,p_identity_verification_ref,
       p_identity_verified_at,p_phone_verified_at);

    INSERT INTO public.security_audit_events
      (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
       resource_type,resource_id,occurred_at)
    VALUES
      (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
       p_actor_user_id,p_tenant_id,'rinovyx.seller_deposit_terms_acceptance',
       p_acceptance_id::text,clock_timestamp());

    RETURN p_acceptance_id;
  END;
  $function$;

  GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz)
    OWNER TO infinyx_platform_finance_executor;
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 167 is forward-only: seller identity verification evidence and acceptance controls must remain auditable.');
};

       OR p_phone_fingerprint !~ '^[a-f0-9]{64}
      (acceptance_id,tenant_id,accepted_by_user_id,contract_version,
       contract_snapshot,contract_sha256,accepted_rate_policy_version,
       accepted_rate_terms_digest,verified_phone_sha256,otp_event_id,
       identity_verification_ref,identity_verified_at,phone_verified_at)
    VALUES
      (p_acceptance_id,p_tenant_id,p_actor_user_id,p_contract_version,
       p_contract_snapshot,p_contract_sha256,p_policy_version,p_policy_digest,
       p_phone_fingerprint,p_otp_event_id,p_identity_verification_ref,
       p_identity_verified_at,p_phone_verified_at);
    RETURN p_acceptance_id;
  END;
  $function$;

  GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz)
    OWNER TO infinyx_platform_finance_executor;
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 167 is forward-only: seller identity verification evidence and acceptance controls must remain auditable.');
};
 THEN
      RAISE EXCEPTION 'Seller deposit terms acceptance identity context mismatch' USING ERRCODE='42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.rinovyx_phone_otp_challenges challenge
       WHERE challenge.event_id=p_otp_event_id::uuid
         AND challenge.tenant_id=p_tenant_id
         AND challenge.user_id=p_actor_user_id
         AND challenge.purpose='seller_deposit_terms'
         AND challenge.phone_fingerprint=p_phone_fingerprint
         AND challenge.verified_at=p_phone_verified_at
         AND challenge.consumed_at=challenge.verified_at
         AND challenge.superseded_at IS NULL
         AND challenge.delivery_status <> 'rejected'
         AND challenge.verified_at >= statement_timestamp()-interval '10 minutes'
    ) THEN
      RAISE EXCEPTION 'Seller deposit terms acceptance requires a fresh consumed OTP proof' USING ERRCODE='23514';
    END IF;
    INSERT INTO public.rinovyx_store_deposit_terms_acceptances
      (acceptance_id,tenant_id,accepted_by_user_id,contract_version,
       contract_snapshot,contract_sha256,accepted_rate_policy_version,
       accepted_rate_terms_digest,verified_phone_sha256,otp_event_id,
       identity_verification_ref,identity_verified_at,phone_verified_at)
    VALUES
      (p_acceptance_id,p_tenant_id,p_actor_user_id,p_contract_version,
       p_contract_snapshot,p_contract_sha256,p_policy_version,p_policy_digest,
       p_phone_fingerprint,p_otp_event_id,p_identity_verification_ref,
       p_identity_verified_at,p_phone_verified_at);
    RETURN p_acceptance_id;
  END;
  $function$;

  GRANT USAGE, CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz)
    OWNER TO infinyx_platform_finance_executor;
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_accept_store_deposit_terms(uuid,text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 167 is forward-only: seller identity verification evidence and acceptance controls must remain auditable.');
};
