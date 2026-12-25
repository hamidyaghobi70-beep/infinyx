exports.shorthands = undefined;

/**
 * Reconcile private refund evidence after an uncertain database commit.
 * Enforce the evidence-ID advisory lock at the table boundary as well as the API.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text)') IS NOT NULL
       OR to_regprocedure('public.lock_rinovyx_refund_evidence_review_insert()') IS NOT NULL
       OR to_regprocedure('public.platform_lock_refund_order(uuid,text,uuid)') IS NOT NULL
       OR to_regprocedure('public.reject_rinovyx_order_identity_mutation()') IS NOT NULL
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_refund_order_executor')
       OR EXISTS (
         SELECT 1 FROM pg_catalog.pg_trigger
          WHERE tgname='rinovyx_refund_evidence_review_insert_lock'
            AND tgrelid='public.rinovyx_refund_bank_evidence_reviews'::regclass
            AND NOT tgisinternal
       ) THEN
      RAISE EXCEPTION 'Refund evidence reconciliation objects already exist; refusing unknown definitions';
    END IF;
    IF to_regclass('public.rinovyx_refund_bank_evidence_reviews') IS NULL
       OR to_regprocedure('public.platform_check_permission(uuid,text)') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_finance_executor') THEN
      RAISE EXCEPTION 'Refund evidence reconciliation prerequisites are missing';
    END IF;
  END;
  $preflight$;

  CREATE FUNCTION public.lock_rinovyx_refund_evidence_review_insert()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog,public
  AS $function$
  BEGIN
    -- Enforce serialization for every insert path, including direct calls to
    -- platform_complete_manual_refund that do not pass through the HTTP route.
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(NEW.evidence_review_id::text,0)
    );
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_refund_evidence_review_insert_lock
    BEFORE INSERT ON public.rinovyx_refund_bank_evidence_reviews
    FOR EACH ROW EXECUTE FUNCTION public.lock_rinovyx_refund_evidence_review_insert();

  GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
  SET LOCAL ROLE infinyx_platform_finance_executor;

  CREATE FUNCTION public.platform_refund_evidence_reconciliation_state(
    p_actor_user_id uuid,
    p_evidence_review_id uuid,
    p_object_key text,
    p_sha256 text,
    p_size_bytes integer,
    p_content_type text
  ) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog,public
  SET row_security = off
  AS $function$
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id',true),'')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR p_object_key IS NULL
       OR p_object_key !~ '^refund-evidence/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[a-f0-9]{64}$'
       OR p_sha256 IS NULL
       OR p_sha256 !~ '^[a-f0-9]{64}$'
       OR p_object_key IS DISTINCT FROM 'refund-evidence/'||p_evidence_review_id::text||'/'||p_sha256
       OR p_size_bytes IS NULL
       OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_content_type IS NULL
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR public.platform_check_permission(p_actor_user_id,'platform.finance.refund.complete') IS DISTINCT FROM 'allowed' THEN
      RAISE EXCEPTION 'Refund evidence reconciliation permission denied or invalid' USING ERRCODE='42501';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_evidence_review_id::text,0));

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_refund_bank_evidence_reviews
       WHERE evidence_review_id=p_evidence_review_id
         AND object_key=p_object_key
         AND sha256=p_sha256
         AND size_bytes=p_size_bytes
         AND content_type=p_content_type
    ) THEN
      RETURN 'matched';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.rinovyx_refund_bank_evidence_reviews
       WHERE evidence_review_id=p_evidence_review_id
    ) THEN
      -- A retry may reuse the same evidence ID with different bytes. The current
      -- upload is deletable only when no committed evidence row references its
      -- exact canonical object key, including rows under another evidence ID.
      IF NOT EXISTS (
        SELECT 1 FROM public.rinovyx_refund_bank_evidence_reviews
         WHERE object_key=p_object_key
      ) THEN
        RETURN 'unreferenced';
      END IF;
      RETURN 'mismatch';
    END IF;

    -- Even without a row for this evidence ID, another committed row must
    -- never lose an object that references the same canonical key.
    IF EXISTS (
      SELECT 1 FROM public.rinovyx_refund_bank_evidence_reviews
       WHERE object_key=p_object_key
    ) THEN
      RETURN 'mismatch';
    END IF;

    RETURN 'absent';
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text) TO infinyx_app;

  -- Keep row-lock UPDATE rights separate from the general finance executor.
  -- This non-login role inherits finance capabilities but owns only refund entry points.
  CREATE ROLE infinyx_platform_refund_order_executor NOLOGIN INHERIT BYPASSRLS;
  GRANT infinyx_platform_finance_executor TO infinyx_platform_refund_order_executor;
  GRANT SELECT (tenant_id, order_id) ON public.orders TO infinyx_platform_refund_order_executor;
  GRANT UPDATE (status) ON public.orders TO infinyx_platform_refund_order_executor;
  REVOKE UPDATE (order_id) ON public.orders FROM infinyx_platform_finance_executor;

  CREATE FUNCTION public.reject_rinovyx_order_identity_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog,public
  AS $function$
  BEGIN
    IF NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
      RAISE EXCEPTION 'Order identity is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_order_identity_immutable
    BEFORE UPDATE OF order_id, tenant_id ON public.orders
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_order_identity_mutation();

  REVOKE ALL ON FUNCTION public.reject_rinovyx_order_identity_mutation() FROM PUBLIC;

  GRANT infinyx_platform_refund_order_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  GRANT CREATE ON SCHEMA public TO infinyx_platform_refund_order_executor;
  SET LOCAL ROLE infinyx_platform_refund_order_executor;

  CREATE FUNCTION public.platform_lock_refund_order(
    p_actor_user_id uuid,
    p_tenant_id text,
    p_order_id uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog,public
  SET row_security = off
  AS $function$
  DECLARE
    order_found boolean := false;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id',true),'')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_tenant_id IS NULL
       OR p_tenant_id !~ '^[A-Za-z0-9._:-]{1,128}$'
       OR p_order_id IS NULL
       OR public.platform_check_permission(p_actor_user_id,'platform.finance.refund.complete') IS DISTINCT FROM 'allowed' THEN
      RAISE EXCEPTION 'Refund order lock permission denied or invalid' USING ERRCODE='42501';
    END IF;

    SELECT true INTO order_found
      FROM public.orders
     WHERE tenant_id=p_tenant_id AND order_id=p_order_id
     FOR UPDATE;

    RETURN COALESCE(order_found,false);
  END;
  $function$;

  ALTER FUNCTION public.platform_record_manual_refund_beneficiary(
    uuid,uuid,text,uuid,text,text,text,text,text,text
  ) OWNER TO infinyx_platform_refund_order_executor;
  ALTER FUNCTION public.platform_complete_manual_refund(
    uuid,uuid,text,uuid,text,text,text,integer,text,text,timestamptz,text,text,bigint,text,text,text
  ) OWNER TO infinyx_platform_refund_order_executor;
  REVOKE ALL ON FUNCTION public.platform_lock_refund_order(uuid,text,uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_lock_refund_order(uuid,text,uuid) TO infinyx_app;

  RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_refund_order_executor;
  REVOKE SET OPTION FOR infinyx_platform_refund_order_executor FROM CURRENT_USER;

  COMMENT ON FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text) IS
    'Permission-checked reconciliation of a deterministic private refund evidence object after uncertain commit; returns matched, mismatch, unreferenced or absent without exposing object metadata.';

  RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;
  REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER;
`);
