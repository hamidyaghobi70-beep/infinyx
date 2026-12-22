exports.shorthands = undefined;
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regclass('public.rinovyx_refund_evidence_cleanup_jobs') IS NOT NULL
       OR to_regprocedure('public.platform_enqueue_refund_evidence_cleanup(uuid,uuid,text,text,integer,text,text)') IS NOT NULL
       OR to_regprocedure('public.rinovyx_claim_refund_evidence_cleanup(integer)') IS NOT NULL
       OR to_regprocedure('public.rinovyx_finish_refund_evidence_cleanup(uuid,uuid,boolean,text)') IS NOT NULL THEN
      RAISE EXCEPTION 'Refund evidence cleanup objects already exist; refusing unknown definitions';
    END IF;
    IF to_regclass('public.rinovyx_refund_bank_evidence_reviews') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_finance_executor')
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='rinovyx_financial_worker') THEN
      RAISE EXCEPTION 'Refund evidence cleanup prerequisites or isolated worker role are missing';
    END IF;
  END;
  $preflight$;

  CREATE TABLE public.rinovyx_refund_evidence_cleanup_jobs (
    cleanup_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    evidence_review_id uuid NOT NULL,
    object_key varchar(512) NOT NULL UNIQUE CHECK (object_key ~ '^refund-evidence/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[a-f0-9]{64}$'),
    sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 12 AND 5242880),
    content_type varchar(64) NOT NULL CHECK (content_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
    reason_code varchar(48) NOT NULL CHECK (reason_code IN ('upload_verification_failed','refund_completion_rejected','uncertain_commit_reconciliation')),
    status varchar(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','protected','exhausted')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 8),
    max_attempts integer NOT NULL DEFAULT 8 CHECK (max_attempts=8),
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    claim_token uuid,
    lease_expires_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz,
    CONSTRAINT refund_evidence_cleanup_identity_matches_key CHECK (object_key LIKE 'refund-evidence/'||evidence_review_id::text||'/%'),
    CONSTRAINT refund_evidence_cleanup_processing_lease CHECK ((status='processing' AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL) OR (status<>'processing' AND claim_token IS NULL AND lease_expires_at IS NULL)),
    CONSTRAINT refund_evidence_cleanup_completed_timestamp CHECK ((status='completed') = (completed_at IS NOT NULL))
  );
  CREATE INDEX rinovyx_refund_evidence_cleanup_due_idx ON public.rinovyx_refund_evidence_cleanup_jobs(next_attempt_at,created_at) WHERE status='pending';
  CREATE INDEX rinovyx_refund_evidence_cleanup_lease_idx ON public.rinovyx_refund_evidence_cleanup_jobs(lease_expires_at,created_at) WHERE status='processing';
  ALTER TABLE public.rinovyx_refund_evidence_cleanup_jobs ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_refund_evidence_cleanup_jobs FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_refund_evidence_cleanup_jobs FROM PUBLIC, infinyx_app, rinovyx_financial_worker;
  GRANT SELECT,INSERT,UPDATE ON public.rinovyx_refund_evidence_cleanup_jobs TO infinyx_platform_finance_executor;

  CREATE FUNCTION public.platform_enqueue_refund_evidence_cleanup(p_actor_user_id uuid,p_evidence_review_id uuid,p_object_key text,p_sha256 text,p_size_bytes integer,p_content_type text,p_reason_code text)
  RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off AS $function$
  BEGIN
    IF p_actor_user_id IS NULL OR NULLIF(current_setting('app.user_id',true),'')::uuid IS DISTINCT FROM p_actor_user_id
       OR p_evidence_review_id IS NULL OR p_object_key IS DISTINCT FROM 'refund-evidence/'||p_evidence_review_id::text||'/'||p_sha256
       OR p_object_key !~ ('^refund-evidence/'||p_evidence_review_id::text||'/[a-f0-9]{64}$')
       OR p_sha256 !~ '^[a-f0-9]{64}$' OR p_size_bytes NOT BETWEEN 12 AND 5242880
       OR p_content_type NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
       OR p_reason_code NOT IN ('upload_verification_failed','refund_completion_rejected','uncertain_commit_reconciliation')
       OR public.platform_check_permission(p_actor_user_id,'platform.finance.refund.complete') IS DISTINCT FROM 'allowed' THEN
      RAISE EXCEPTION 'Refund evidence cleanup enqueue denied or invalid' USING ERRCODE='42501';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_evidence_review_id::text,0));
    IF EXISTS (SELECT 1 FROM public.rinovyx_refund_bank_evidence_reviews WHERE object_key=p_object_key) THEN RETURN false; END IF;
    INSERT INTO public.rinovyx_refund_evidence_cleanup_jobs(evidence_review_id,object_key,sha256,size_bytes,content_type,reason_code)
    VALUES(p_evidence_review_id,p_object_key,p_sha256,p_size_bytes,p_content_type,p_reason_code)
    ON CONFLICT(object_key) DO UPDATE SET status='pending',attempts=0,next_attempt_at=clock_timestamp(),
      claim_token=NULL,lease_expires_at=NULL,last_error_code=NULL,updated_at=clock_timestamp(),completed_at=NULL
      WHERE public.rinovyx_refund_evidence_cleanup_jobs.status IN ('completed','exhausted');
    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_claim_refund_evidence_cleanup(p_batch_size integer)
  RETURNS TABLE(cleanup_id uuid,evidence_review_id uuid,object_key text,claim_token uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off AS $function$
  DECLARE candidate record; claimed record; processed_count integer := 0;
  BEGIN
    IF NOT pg_catalog.pg_has_role(session_user,'rinovyx_financial_worker','MEMBER') OR p_batch_size NOT BETWEEN 1 AND 50 THEN
      RAISE EXCEPTION 'Refund evidence cleanup worker denied or invalid batch' USING ERRCODE='42501';
    END IF;
    -- Scan the ordered due queue until this worker has processed the requested
    -- number of rows. A pre-lock LIMIT can strand all later work behind locked rows.
    FOR candidate IN
      SELECT j.cleanup_id,j.evidence_review_id,j.object_key FROM public.rinovyx_refund_evidence_cleanup_jobs j
       WHERE j.attempts<j.max_attempts
         AND ((j.status='pending' AND j.next_attempt_at<=clock_timestamp()) OR (j.status='processing' AND j.lease_expires_at<=clock_timestamp()))
       ORDER BY j.next_attempt_at,j.created_at
    LOOP
      IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.evidence_review_id::text,0)) THEN
        CONTINUE;
      END IF;
      UPDATE public.rinovyx_refund_evidence_cleanup_jobs j
         SET status='processing',attempts=j.attempts+1,claim_token=gen_random_uuid(),
             lease_expires_at=clock_timestamp()+interval '2 minutes',updated_at=clock_timestamp(),last_error_code=NULL
       WHERE j.cleanup_id=candidate.cleanup_id AND j.attempts<j.max_attempts
         AND ((j.status='pending' AND j.next_attempt_at<=clock_timestamp()) OR (j.status='processing' AND j.lease_expires_at<=clock_timestamp()))
       RETURNING j.cleanup_id,j.evidence_review_id,j.object_key,j.claim_token INTO claimed;
      IF NOT FOUND THEN CONTINUE; END IF;
      IF EXISTS(SELECT 1 FROM public.rinovyx_refund_bank_evidence_reviews e WHERE e.object_key=claimed.object_key) THEN
        UPDATE public.rinovyx_refund_evidence_cleanup_jobs SET status='protected',claim_token=NULL,lease_expires_at=NULL,
          updated_at=clock_timestamp(),last_error_code='object_became_referenced' WHERE rinovyx_refund_evidence_cleanup_jobs.cleanup_id=claimed.cleanup_id;
        processed_count:=processed_count+1;
        EXIT WHEN processed_count>=p_batch_size;
        CONTINUE;
      END IF;
      cleanup_id:=claimed.cleanup_id; evidence_review_id:=claimed.evidence_review_id;
      object_key:=claimed.object_key; claim_token:=claimed.claim_token; RETURN NEXT;
      processed_count:=processed_count+1;
      EXIT WHEN processed_count>=p_batch_size;
    END LOOP;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_finish_refund_evidence_cleanup(p_cleanup_id uuid,p_claim_token uuid,p_deleted boolean,p_error_code text)
  RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off AS $function$
  DECLARE current_attempt integer;
  BEGIN
    IF NOT pg_catalog.pg_has_role(session_user,'rinovyx_financial_worker','MEMBER') OR p_cleanup_id IS NULL OR p_claim_token IS NULL
       OR p_deleted IS NULL OR (p_deleted AND p_error_code IS NOT NULL)
       OR (NOT p_deleted AND p_error_code IS DISTINCT FROM 'storage_delete_failed') THEN
      RAISE EXCEPTION 'Refund evidence cleanup result denied or invalid' USING ERRCODE='42501';
    END IF;
    SELECT attempts INTO current_attempt FROM public.rinovyx_refund_evidence_cleanup_jobs
     WHERE cleanup_id=p_cleanup_id AND status='processing' AND claim_token=p_claim_token FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF p_deleted THEN
      UPDATE public.rinovyx_refund_evidence_cleanup_jobs SET status='completed',claim_token=NULL,lease_expires_at=NULL,
        completed_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code=NULL WHERE cleanup_id=p_cleanup_id;
    ELSIF current_attempt>=8 THEN
      UPDATE public.rinovyx_refund_evidence_cleanup_jobs SET status='exhausted',claim_token=NULL,lease_expires_at=NULL,
        updated_at=clock_timestamp(),last_error_code=p_error_code WHERE cleanup_id=p_cleanup_id;
    ELSE
      UPDATE public.rinovyx_refund_evidence_cleanup_jobs SET status='pending',claim_token=NULL,lease_expires_at=NULL,
        next_attempt_at=clock_timestamp()+LEAST(interval '6 hours',interval '30 seconds'*power(2,current_attempt)),
        updated_at=clock_timestamp(),last_error_code=p_error_code WHERE cleanup_id=p_cleanup_id;
    END IF;
    RETURN true;
  END;
  $function$;

  ALTER FUNCTION public.platform_enqueue_refund_evidence_cleanup(uuid,uuid,text,text,integer,text,text) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.rinovyx_claim_refund_evidence_cleanup(integer) OWNER TO infinyx_platform_finance_executor;
  ALTER FUNCTION public.rinovyx_finish_refund_evidence_cleanup(uuid,uuid,boolean,text) OWNER TO infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.platform_enqueue_refund_evidence_cleanup(uuid,uuid,text,text,integer,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_claim_refund_evidence_cleanup(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_finish_refund_evidence_cleanup(uuid,uuid,boolean,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.platform_enqueue_refund_evidence_cleanup(uuid,uuid,text,text,integer,text,text) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.rinovyx_claim_refund_evidence_cleanup(integer) TO rinovyx_financial_worker;
  GRANT EXECUTE ON FUNCTION public.rinovyx_finish_refund_evidence_cleanup(uuid,uuid,boolean,text) TO rinovyx_financial_worker;
  COMMENT ON TABLE public.rinovyx_refund_evidence_cleanup_jobs IS 'Durable bounded retry queue for DB-proven orphan private refund evidence; no bytes or storage credentials.';
`);
exports.down = () => { throw new Error('Migration 149 is forward-only: cleanup attempts and outcomes are durable audit evidence.'); };
