exports.shorthands = undefined;

/**
 * Reconcile private refund evidence after an uncertain database commit.
 * The same transaction-scoped advisory lock serializes upload, completion,
 * and compensating cleanup for one deterministic evidence ID.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text)') IS NOT NULL THEN
      RAISE EXCEPTION 'Refund evidence reconciliation function already exists; refusing unknown definition';
    END IF;
    IF to_regclass('public.rinovyx_refund_bank_evidence_reviews') IS NULL
       OR to_regprocedure('public.platform_check_permission(uuid,text)') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_finance_executor') THEN
      RAISE EXCEPTION 'Refund evidence reconciliation prerequisites are missing';
    END IF;
  END;
  $preflight$;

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
       OR p_object_key !~ '^refund-evidence/[0-9a-f-]{36}/[a-f0-9]{64}       OR p_sha256 IS NULL
       OR p_sha256 !~ '^[a-f0-9]{64}$'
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
      RETURN 'mismatch';
    END IF;

    RETURN 'absent';
  END;
  $function$;

  ALTER FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text)
    OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text) TO infinyx_app;

  COMMENT ON FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text) IS
    'Permission-checked reconciliation of a deterministic private refund evidence object after uncertain commit; returns matched, mismatch or absent without exposing object metadata.';
`);

       OR p_object_key IS DISTINCT FROM 'refund-evidence/'||p_evidence_review_id::text||'/'||p_sha256
       OR p_sha256 IS NULL
       OR p_sha256 !~ '^[a-f0-9]{64}$'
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
      RETURN 'mismatch';
    END IF;

    RETURN 'absent';
  END;
  $function$;

  ALTER FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text)
    OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text) TO infinyx_app;

  COMMENT ON FUNCTION public.platform_refund_evidence_reconciliation_state(uuid,uuid,text,text,integer,text) IS
    'Permission-checked reconciliation of a deterministic private refund evidence object after uncertain commit; returns matched, mismatch or absent without exposing object metadata.';
`);
