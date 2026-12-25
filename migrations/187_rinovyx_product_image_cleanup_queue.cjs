exports.shorthands = undefined;

/**
 * Durable, tenant-safe cleanup for private product-image objects. The trigger
 * queues replaced/deleted objects in the same transaction as metadata changes;
 * the isolated worker deletes only objects proven unreferenced at claim time.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regclass('public.rinovyx_product_image_cleanup_jobs') IS NOT NULL
       OR to_regprocedure('public.rinovyx_enqueue_product_image_cleanup(text,uuid,text,text)') IS NOT NULL
       OR to_regprocedure('public.rinovyx_claim_product_image_cleanup(integer)') IS NOT NULL
       OR to_regprocedure('public.rinovyx_finish_product_image_cleanup(uuid,uuid,boolean,text)') IS NOT NULL
       OR to_regprocedure('public.rinovyx_queue_product_image_cleanup_after_change()') IS NOT NULL THEN
      RAISE EXCEPTION 'Product image cleanup objects already exist; refusing unknown definitions';
    END IF;
    IF to_regclass('public.rinovyx_private_product_images') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_app')
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='rinovyx_financial_worker') THEN
      RAISE EXCEPTION 'Product image cleanup prerequisites or isolated worker role are missing';
    END IF;
  END;
  $preflight$;

  DO $roles$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_product_image_cleanup_executor') THEN
      EXECUTE 'CREATE ROLE infinyx_product_image_cleanup_executor NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='rinovyx_product_image_cleanup_worker') THEN
      EXECUTE 'CREATE ROLE rinovyx_product_image_cleanup_worker NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE';
    END IF;
  END;
  $roles$;
  ALTER ROLE infinyx_product_image_cleanup_executor NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  ALTER ROLE rinovyx_product_image_cleanup_worker NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  GRANT USAGE,CREATE ON SCHEMA public TO infinyx_product_image_cleanup_executor;
  GRANT USAGE ON SCHEMA public TO rinovyx_product_image_cleanup_worker;
  GRANT rinovyx_product_image_cleanup_worker TO rinovyx_financial_worker;

  CREATE TABLE public.rinovyx_product_image_cleanup_jobs (
    cleanup_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    product_id uuid NOT NULL,
    object_key varchar(256) NOT NULL UNIQUE
      CHECK (object_key ~ '^product-images/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
    reason_code varchar(40) NOT NULL
      CHECK (reason_code IN ('replaced','product_deleted','upload_verification_failed','upload_commit_uncertain')),
    status varchar(16) NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending','processing','completed','protected','exhausted')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 8),
    max_attempts integer NOT NULL DEFAULT 8 CHECK (max_attempts=8),
    next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    claim_token uuid,
    lease_expires_at timestamptz,
    last_error_code varchar(64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz,
    CONSTRAINT rinovyx_product_image_cleanup_lease CHECK (
      (status='processing' AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL)
      OR (status<>'processing' AND claim_token IS NULL AND lease_expires_at IS NULL)
    ),
    CONSTRAINT rinovyx_product_image_cleanup_completed CHECK ((status='completed') = (completed_at IS NOT NULL))
  );
  CREATE INDEX rinovyx_product_image_cleanup_due_idx
    ON public.rinovyx_product_image_cleanup_jobs(next_attempt_at,created_at) WHERE status='pending';
  CREATE INDEX rinovyx_product_image_cleanup_lease_idx
    ON public.rinovyx_product_image_cleanup_jobs(lease_expires_at,created_at) WHERE status='processing';
  ALTER TABLE public.rinovyx_product_image_cleanup_jobs ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_product_image_cleanup_jobs FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_product_image_cleanup_executor_access
    ON public.rinovyx_product_image_cleanup_jobs
    TO infinyx_product_image_cleanup_executor USING (true) WITH CHECK (true);
  REVOKE ALL ON public.rinovyx_product_image_cleanup_jobs FROM PUBLIC, infinyx_app, rinovyx_financial_worker;
  GRANT SELECT,INSERT,UPDATE ON public.rinovyx_product_image_cleanup_jobs TO infinyx_product_image_cleanup_executor;
  CREATE POLICY rinovyx_product_image_metadata_cleanup_executor_read
    ON public.rinovyx_private_product_images
    TO infinyx_product_image_cleanup_executor USING (true);

  GRANT SELECT ON public.rinovyx_private_product_images TO infinyx_product_image_cleanup_executor;

  CREATE FUNCTION public.rinovyx_queue_product_image_cleanup_after_change()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path=pg_catalog,public SET row_security=on AS $function$
  DECLARE old_row record;
  BEGIN
    old_row := OLD;
    IF NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_roles
          WHERE rolname=session_user AND rolsuper
       )
       AND pg_catalog.pg_has_role(session_user,'infinyx_app','MEMBER')
       AND current_setting('app.tenant_id',true) IS DISTINCT FROM old_row.tenant_id THEN
      RAISE EXCEPTION 'Product image cleanup tenant context mismatch' USING ERRCODE='42501';
    END IF;
    IF TG_OP='UPDATE' THEN
      IF NEW.object_key IS NOT DISTINCT FROM OLD.object_key THEN
        RETURN NEW;
      END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM public.rinovyx_private_product_images image WHERE image.object_key=old_row.object_key) THEN
      IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
    END IF;
    INSERT INTO public.rinovyx_product_image_cleanup_jobs(tenant_id,product_id,object_key,reason_code)
    VALUES(old_row.tenant_id,old_row.product_id,old_row.object_key,
      CASE WHEN TG_OP='DELETE' THEN 'product_deleted' ELSE 'replaced' END)
    ON CONFLICT(object_key) DO NOTHING;
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END;
  $function$;

  CREATE TRIGGER rinovyx_private_product_image_cleanup_after_update
    AFTER UPDATE OF object_key ON public.rinovyx_private_product_images
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_queue_product_image_cleanup_after_change();
  CREATE TRIGGER rinovyx_private_product_image_cleanup_after_delete
    AFTER DELETE ON public.rinovyx_private_product_images
    FOR EACH ROW EXECUTE FUNCTION public.rinovyx_queue_product_image_cleanup_after_change();

  CREATE FUNCTION public.rinovyx_enqueue_product_image_cleanup(
    p_tenant_id text,p_product_id uuid,p_object_key text,p_reason_code text
  ) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
  SET search_path=pg_catalog,public SET row_security=on AS $function$
  BEGIN
    IF NOT pg_catalog.pg_has_role(session_user,'infinyx_app','MEMBER')
       OR p_tenant_id IS NULL OR p_product_id IS NULL
       OR current_setting('app.tenant_id',true) IS DISTINCT FROM p_tenant_id
       OR NULLIF(current_setting('app.user_id',true),'') IS NULL
       OR p_object_key !~ '^product-images/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       OR p_reason_code NOT IN ('upload_verification_failed','upload_commit_uncertain') THEN
      RAISE EXCEPTION 'Product image cleanup enqueue denied or invalid' USING ERRCODE='42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.rinovyx_private_product_images image WHERE image.object_key=p_object_key) THEN
      RETURN false;
    END IF;
    INSERT INTO public.rinovyx_product_image_cleanup_jobs(tenant_id,product_id,object_key,reason_code)
    VALUES(p_tenant_id,p_product_id,p_object_key,p_reason_code)
    ON CONFLICT(object_key) DO NOTHING;
    RETURN true;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_claim_product_image_cleanup(p_batch_size integer)
  RETURNS TABLE(cleanup_id uuid,object_key text,claim_token uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=on AS $function$
  DECLARE candidate record; claimed record; processed_count integer := 0;
  BEGIN
    IF NOT pg_catalog.pg_has_role(session_user,'rinovyx_product_image_cleanup_worker','MEMBER')
       OR p_batch_size NOT BETWEEN 1 AND 50 THEN
      RAISE EXCEPTION 'Product image cleanup worker denied or invalid batch' USING ERRCODE='42501';
    END IF;
    FOR candidate IN
      SELECT j.cleanup_id,j.object_key FROM public.rinovyx_product_image_cleanup_jobs j
       WHERE ((j.attempts<j.max_attempts AND j.status='pending' AND j.next_attempt_at<=clock_timestamp())
           OR (j.status='processing' AND j.lease_expires_at<=clock_timestamp()))
       ORDER BY j.next_attempt_at,j.created_at
    LOOP
      IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.object_key,0)) THEN
        CONTINUE;
      END IF;
      UPDATE public.rinovyx_product_image_cleanup_jobs AS cleanup_job
         SET status='exhausted',claim_token=NULL,lease_expires_at=NULL,
             updated_at=clock_timestamp(),last_error_code='lease_expired_after_max_attempts'
       WHERE cleanup_job.cleanup_id=candidate.cleanup_id AND cleanup_job.status='processing'
         AND cleanup_job.lease_expires_at<=clock_timestamp()
         AND cleanup_job.attempts>=cleanup_job.max_attempts;
      IF FOUND THEN
        processed_count:=processed_count+1;
        EXIT WHEN processed_count>=p_batch_size;
        CONTINUE;
      END IF;
      UPDATE public.rinovyx_product_image_cleanup_jobs j
         SET status='processing',attempts=j.attempts+1,claim_token=gen_random_uuid(),
             lease_expires_at=clock_timestamp()+interval '2 minutes',
             updated_at=clock_timestamp(),last_error_code=NULL
       WHERE j.cleanup_id=candidate.cleanup_id AND j.attempts<j.max_attempts
         AND ((j.status='pending' AND j.next_attempt_at<=clock_timestamp())
           OR (j.status='processing' AND j.lease_expires_at<=clock_timestamp()))
       RETURNING j.cleanup_id,j.object_key,j.claim_token INTO claimed;
      IF NOT FOUND THEN CONTINUE; END IF;
      IF EXISTS(SELECT 1 FROM public.rinovyx_private_product_images image WHERE image.object_key=claimed.object_key) THEN
        UPDATE public.rinovyx_product_image_cleanup_jobs
           SET status='protected',claim_token=NULL,lease_expires_at=NULL,
               updated_at=clock_timestamp(),last_error_code='object_became_referenced'
         WHERE rinovyx_product_image_cleanup_jobs.cleanup_id=claimed.cleanup_id;
        processed_count:=processed_count+1;
        EXIT WHEN processed_count>=p_batch_size;
        CONTINUE;
      END IF;
      cleanup_id:=claimed.cleanup_id; object_key:=claimed.object_key; claim_token:=claimed.claim_token;
      RETURN NEXT;
      processed_count:=processed_count+1;
      EXIT WHEN processed_count>=p_batch_size;
    END LOOP;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_finish_product_image_cleanup(
    p_cleanup_id uuid,p_claim_token uuid,p_deleted boolean,p_error_code text
  ) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
  SET search_path=pg_catalog,public SET row_security=on AS $function$
  DECLARE current_attempt integer;
  BEGIN
    IF NOT pg_catalog.pg_has_role(session_user,'rinovyx_product_image_cleanup_worker','MEMBER')
       OR p_cleanup_id IS NULL OR p_claim_token IS NULL OR p_deleted IS NULL
       OR (p_deleted AND p_error_code IS NOT NULL)
       OR (NOT p_deleted AND p_error_code IS DISTINCT FROM 'storage_delete_failed') THEN
      RAISE EXCEPTION 'Product image cleanup result denied or invalid' USING ERRCODE='42501';
    END IF;
    SELECT cleanup_job.attempts INTO current_attempt
      FROM public.rinovyx_product_image_cleanup_jobs AS cleanup_job
     WHERE cleanup_job.cleanup_id=p_cleanup_id
       AND cleanup_job.status='processing'
       AND cleanup_job.claim_token=p_claim_token
     FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF p_deleted THEN
      UPDATE public.rinovyx_product_image_cleanup_jobs AS cleanup_job
         SET status='completed',claim_token=NULL,lease_expires_at=NULL,
             completed_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code=NULL
       WHERE cleanup_job.cleanup_id=p_cleanup_id;
    ELSIF current_attempt>=8 THEN
      UPDATE public.rinovyx_product_image_cleanup_jobs AS cleanup_job
         SET status='exhausted',claim_token=NULL,lease_expires_at=NULL,
             updated_at=clock_timestamp(),last_error_code=p_error_code
       WHERE cleanup_job.cleanup_id=p_cleanup_id;
    ELSE
      UPDATE public.rinovyx_product_image_cleanup_jobs AS cleanup_job
         SET status='pending',claim_token=NULL,lease_expires_at=NULL,
             next_attempt_at=clock_timestamp()+LEAST(interval '6 hours',interval '30 seconds'*power(2,current_attempt-1)),
             updated_at=clock_timestamp(),last_error_code=p_error_code
       WHERE cleanup_job.cleanup_id=p_cleanup_id;
    END IF;
    RETURN true;
  END;
  $function$;

  GRANT infinyx_product_image_cleanup_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  ALTER FUNCTION public.rinovyx_queue_product_image_cleanup_after_change() OWNER TO infinyx_product_image_cleanup_executor;
  ALTER FUNCTION public.rinovyx_enqueue_product_image_cleanup(text,uuid,text,text) OWNER TO infinyx_product_image_cleanup_executor;
  ALTER FUNCTION public.rinovyx_claim_product_image_cleanup(integer) OWNER TO infinyx_product_image_cleanup_executor;
  ALTER FUNCTION public.rinovyx_finish_product_image_cleanup(uuid,uuid,boolean,text) OWNER TO infinyx_product_image_cleanup_executor;
  SET LOCAL ROLE infinyx_product_image_cleanup_executor;
REVOKE ALL ON FUNCTION public.rinovyx_queue_product_image_cleanup_after_change() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_enqueue_product_image_cleanup(text,uuid,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_claim_product_image_cleanup(integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_finish_product_image_cleanup(uuid,uuid,boolean,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_enqueue_product_image_cleanup(text,uuid,text,text) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.rinovyx_claim_product_image_cleanup(integer) TO rinovyx_product_image_cleanup_worker;
  GRANT EXECUTE ON FUNCTION public.rinovyx_finish_product_image_cleanup(uuid,uuid,boolean,text) TO rinovyx_product_image_cleanup_worker;
  RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM infinyx_product_image_cleanup_executor;
  REVOKE SET OPTION FOR infinyx_product_image_cleanup_executor FROM CURRENT_USER;
  COMMENT ON TABLE public.rinovyx_product_image_cleanup_jobs IS
    'Durable bounded retry queue for unreferenced private product-image objects; stores keys and outcomes only, never bytes or storage credentials.';
`);

exports.down = () => {
  throw new Error('Migration 187 is forward-only: cleanup attempts and outcomes are durable storage audit evidence.');
};
