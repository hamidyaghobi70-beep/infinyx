exports.shorthands = undefined;

/**
 * Gives quota-rejected uploads an explicit durable cleanup reason instead of
 * misclassifying them as failed provider uploads.
 */
exports.up = pgm => pgm.sql(`
  ALTER TABLE public.rinovyx_product_image_cleanup_jobs
    DROP CONSTRAINT rinovyx_product_image_cleanup_jobs_reason_code_check;

  ALTER TABLE public.rinovyx_product_image_cleanup_jobs
    ADD CONSTRAINT rinovyx_product_image_cleanup_jobs_reason_code_check
    CHECK (reason_code IN (
      'replaced',
      'product_deleted',
      'upload_verification_failed',
      'upload_commit_uncertain',
      'store_quota_exceeded'
    ));

  GRANT infinyx_product_image_cleanup_executor TO CURRENT_USER
    WITH SET TRUE, INHERIT FALSE;
  GRANT CREATE ON SCHEMA public TO infinyx_product_image_cleanup_executor;
  SET LOCAL ROLE infinyx_product_image_cleanup_executor;

  CREATE OR REPLACE FUNCTION public.rinovyx_enqueue_product_image_cleanup(
    p_tenant_id text,p_product_id uuid,p_object_key text,p_reason_code text
  ) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
  SET search_path=pg_catalog,public SET row_security=on AS $function$
  BEGIN
    IF NOT pg_catalog.pg_has_role(session_user,'infinyx_app','MEMBER')
       OR p_tenant_id IS NULL OR p_product_id IS NULL
       OR current_setting('app.tenant_id',true) IS DISTINCT FROM p_tenant_id
       OR NULLIF(current_setting('app.user_id',true),'') IS NULL
       OR p_object_key IS NULL
       OR p_object_key !~ '^product-images/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       OR p_reason_code NOT IN (
         'upload_verification_failed',
         'upload_commit_uncertain',
         'store_quota_exceeded'
       ) THEN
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

  RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_product_image_cleanup_executor;
  REVOKE SET OPTION FOR infinyx_product_image_cleanup_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 196 is forward-only: durable quota cleanup reasons must remain valid.');
};
