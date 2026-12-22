exports.shorthands = undefined;

/**
 * Audited, permission-checked retrieval of private manual refund evidence.
 * The application receives metadata only; bytes remain in private object storage.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.platform_read_manual_refund_evidence(uuid,uuid,text)') IS NOT NULL THEN
      RAISE EXCEPTION 'Refund evidence read function already exists; refusing unknown definition';
    END IF;
    IF to_regclass('public.rinovyx_refund_bank_evidence_reviews') IS NULL
       OR to_regclass('public.security_audit_events') IS NULL
       OR to_regprocedure('public.platform_check_permission(uuid,text)') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_finance_executor') THEN
      RAISE EXCEPTION 'Refund evidence read prerequisites are missing';
    END IF;
  END;
  $preflight$;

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
      RETURN NULL;
    END IF;

    INSERT INTO public.security_audit_events
      (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
       resource_type,resource_id,reason_code,occurred_at)
    VALUES
      (gen_random_uuid(),'privileged.action','succeeded',evidence.evidence_review_id,
       p_actor_user_id,evidence.tenant_id,'rinovyx.refund.evidence',
       evidence.evidence_review_id::text,'manual_refund_evidence_viewed',clock_timestamp());

    RETURN jsonb_build_object(
      'objectKey',evidence.object_key,
      'contentType',evidence.content_type,
      'sizeBytes',evidence.size_bytes,
      'sha256',evidence.sha256
    );
  END;
  $function$;

  ALTER FUNCTION public.platform_read_manual_refund_evidence(uuid,uuid,text)
    OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.platform_read_manual_refund_evidence(uuid,uuid,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_read_manual_refund_evidence(uuid,uuid,text) TO infinyx_app;

  COMMENT ON FUNCTION public.platform_read_manual_refund_evidence(uuid,uuid,text) IS
    'Permission-checked and audited lookup of private refund evidence metadata; never returns bytes, public URLs or storage credentials.';
`);

exports.down = () => {
  throw new Error('Migration 138 is forward-only to preserve private refund evidence access audit history.');
};
