exports.shorthands = undefined;

/**
 * Audited, permission-checked retrieval of private manual refund evidence.
 * The application receives metadata only; bytes remain in private object storage.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.platform_read_manual_refund_evidence(uuid,uuid,text)') IS NOT NULL
       OR to_regprocedure('public.platform_record_manual_refund_evidence_viewed(uuid,uuid)') IS NOT NULL THEN
      RAISE EXCEPTION 'Refund evidence read/audit function already exists; refusing unknown definition';
    END IF;
    IF to_regclass('public.rinovyx_refund_bank_evidence_reviews') IS NULL
       OR to_regclass('public.security_audit_events') IS NULL
       OR to_regprocedure('public.platform_check_permission(uuid,text)') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_finance_executor') THEN
      RAISE EXCEPTION 'Refund evidence read prerequisites are missing';
    END IF;
  END;
  $preflight$;

  GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor;
  SET LOCAL ROLE infinyx_platform_finance_executor;

  CREATE FUNCTION public.platform_read_manual_refund_evidence(
    p_actor_user_id uuid,
    p_order_id uuid,
    p_refund_reference text
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog,public
  SET row_security = off
  AS $function$
  DECLARE evidence public.rinovyx_refund_bank_evidence_reviews%ROWTYPE; evidence_count integer;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id',true),'')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_order_id IS NULL
       OR p_refund_reference IS NULL
       OR p_refund_reference !~ '^[A-Za-z0-9._:-]{4,96}$'
       OR public.platform_check_permission(p_actor_user_id,'platform.finance.refund.complete') IS DISTINCT FROM 'allowed' THEN
      RAISE EXCEPTION 'Refund evidence read permission denied or invalid' USING ERRCODE='42501';
    END IF;

    SELECT count(*) INTO evidence_count
      FROM public.rinovyx_refund_bank_evidence_reviews e
     WHERE e.order_id=p_order_id AND e.refund_reference=p_refund_reference;
    IF evidence_count <> 1 THEN
      RETURN NULL;
    END IF;

    SELECT e.* INTO evidence
      FROM public.rinovyx_refund_bank_evidence_reviews e
     WHERE e.order_id=p_order_id AND e.refund_reference=p_refund_reference;

    -- The route records the view event only after private object bytes have
    -- been fetched and verified successfully. A metadata lookup is not a view.

    RETURN jsonb_build_object(
      'evidenceReviewId',evidence.evidence_review_id,
      'objectKey',evidence.object_key,
      'contentType',evidence.content_type,
      'sizeBytes',evidence.size_bytes,
      'sha256',evidence.sha256
    );
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.platform_read_manual_refund_evidence(uuid,uuid,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_read_manual_refund_evidence(uuid,uuid,text) TO infinyx_app;

  CREATE FUNCTION public.platform_record_manual_refund_evidence_viewed(
    p_actor_user_id uuid,
    p_evidence_review_id uuid
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog,public
  SET row_security = off
  AS $function$
  DECLARE evidence_tenant_id text; evidence_count integer;
  BEGIN
    IF p_actor_user_id IS NULL
       OR NULLIF(current_setting('app.user_id',true),'')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL
       OR public.platform_check_permission(p_actor_user_id,'platform.finance.refund.complete') IS DISTINCT FROM 'allowed' THEN
      RAISE EXCEPTION 'Refund evidence view audit permission denied or invalid' USING ERRCODE='42501';
    END IF;

    SELECT count(*) INTO evidence_count
      FROM public.rinovyx_refund_bank_evidence_reviews e
     WHERE e.evidence_review_id=p_evidence_review_id;
    IF evidence_count <> 1 THEN
      RETURN false;
    END IF;

    SELECT e.tenant_id INTO evidence_tenant_id
      FROM public.rinovyx_refund_bank_evidence_reviews e
     WHERE e.evidence_review_id=p_evidence_review_id;

    INSERT INTO public.security_audit_events
      (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
       resource_type,resource_id,reason_code,occurred_at)
    VALUES
      (gen_random_uuid(),'privileged.action','succeeded',p_evidence_review_id,
       p_actor_user_id,evidence_tenant_id,'rinovyx.refund.evidence',
       p_evidence_review_id::text,'manual_refund_evidence_viewed',clock_timestamp());

    RETURN true;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.platform_record_manual_refund_evidence_viewed(uuid,uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_record_manual_refund_evidence_viewed(uuid,uuid) TO infinyx_app;

  COMMENT ON FUNCTION public.platform_read_manual_refund_evidence(uuid,uuid,text) IS
    'Permission-checked lookup of private refund evidence metadata; never returns bytes, public URLs or storage credentials.';
  COMMENT ON FUNCTION public.platform_record_manual_refund_evidence_viewed(uuid,uuid) IS
    'Append-only audit event for a private refund evidence view, called only after the application has fetched and verified the stored bytes.';

  RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;
  REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 138 is forward-only to preserve private refund evidence access audit history.');
};
