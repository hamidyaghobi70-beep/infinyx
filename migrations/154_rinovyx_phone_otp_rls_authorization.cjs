exports.shorthands = undefined;

/**
 * Keep OTP tenant/user RLS authorization compatible with the least-privilege
 * application role. RLS policy expressions cannot query tenant_memberships
 * directly because infinyx_app intentionally has no table-level SELECT grant.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.rinovyx_phone_otp_actor_is_seller_admin(text,uuid)') IS NOT NULL THEN
      RAISE EXCEPTION 'RINOVYX OTP RLS helper already exists; refusing unknown definition';
    END IF;
    IF to_regclass('public.rinovyx_phone_otp_challenges') IS NULL
       OR to_regclass('public.tenant_memberships') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_app') THEN
      RAISE EXCEPTION 'RINOVYX OTP RLS prerequisites are missing';
    END IF;
  END;
  $preflight$;

  CREATE FUNCTION public.rinovyx_phone_otp_actor_is_seller_admin(
    requested_tenant_id text,
    requested_user_id uuid
  ) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path=pg_catalog,public
  SET row_security=off
  AS $function$
    SELECT requested_tenant_id IS NOT NULL
       AND requested_user_id IS NOT NULL
       AND current_setting('app.tenant_id',true) IS NOT DISTINCT FROM requested_tenant_id
       AND current_setting('app.user_id',true) IS NOT DISTINCT FROM requested_user_id::text
       AND EXISTS (
         SELECT 1
           FROM public.tenant_memberships membership
          WHERE membership.tenant_id=requested_tenant_id
            AND membership.internal_user_id=requested_user_id
            AND membership.status='active'
            AND membership.role IN ('owner','admin')
       );
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_phone_otp_actor_is_seller_admin(text,uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_phone_otp_actor_is_seller_admin(text,uuid) TO infinyx_app;

  DROP POLICY rinovyx_phone_otp_challenges_tenant_user_policy
    ON public.rinovyx_phone_otp_challenges;
  CREATE POLICY rinovyx_phone_otp_challenges_tenant_user_policy
    ON public.rinovyx_phone_otp_challenges FOR ALL TO infinyx_app
    USING (public.rinovyx_phone_otp_actor_is_seller_admin(tenant_id,user_id))
    WITH CHECK (public.rinovyx_phone_otp_actor_is_seller_admin(tenant_id,user_id));

  DROP POLICY rinovyx_phone_otp_events_tenant_user_read_policy
    ON public.rinovyx_phone_otp_events;
  CREATE POLICY rinovyx_phone_otp_events_tenant_user_read_policy
    ON public.rinovyx_phone_otp_events FOR SELECT TO infinyx_app
    USING (public.rinovyx_phone_otp_actor_is_seller_admin(tenant_id,user_id));

  COMMENT ON FUNCTION public.rinovyx_phone_otp_actor_is_seller_admin(text,uuid)
    IS 'Checks transaction-bound active seller owner/admin scope without granting the application direct tenant_memberships reads.';
`);

exports.down = () => {
  throw new Error('Migration 154 is forward-only: OTP RLS authorization must not regress to direct membership-table reads.');
};
