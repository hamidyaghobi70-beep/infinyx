exports.shorthands = undefined;

/**
 * Preserve least-privilege tenant membership checks for OTP RLS policies.
 * The application role intentionally has no direct SELECT access to tenant_memberships.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.rinovyx_phone_otp_actor_is_active_owner_admin(text,uuid)') IS NOT NULL THEN
      RAISE EXCEPTION 'RINOVYX phone OTP membership helper already exists; refusing unknown definition';
    END IF;
    IF to_regclass('public.rinovyx_phone_otp_challenges') IS NULL
       OR to_regclass('public.rinovyx_phone_otp_events') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_app') THEN
      RAISE EXCEPTION 'RINOVYX phone OTP migrations 152 and 153 are required';
    END IF;
  END;
  $preflight$;

  CREATE FUNCTION public.rinovyx_phone_otp_actor_is_active_owner_admin(
    requested_tenant_id text,
    requested_user_id uuid
  )
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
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

  REVOKE ALL ON FUNCTION public.rinovyx_phone_otp_actor_is_active_owner_admin(text,uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_phone_otp_actor_is_active_owner_admin(text,uuid) TO infinyx_app;

  DROP POLICY IF EXISTS rinovyx_phone_otp_challenges_tenant_user_policy
    ON public.rinovyx_phone_otp_challenges;
  CREATE POLICY rinovyx_phone_otp_challenges_tenant_user_policy
    ON public.rinovyx_phone_otp_challenges FOR ALL TO infinyx_app
    USING (
      rinovyx_phone_otp_challenges.tenant_id=current_setting('app.tenant_id',true)
      AND rinovyx_phone_otp_challenges.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      AND public.rinovyx_phone_otp_actor_is_active_owner_admin(
        rinovyx_phone_otp_challenges.tenant_id,
        rinovyx_phone_otp_challenges.user_id
      )
    )
    WITH CHECK (
      rinovyx_phone_otp_challenges.tenant_id=current_setting('app.tenant_id',true)
      AND rinovyx_phone_otp_challenges.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      AND public.rinovyx_phone_otp_actor_is_active_owner_admin(
        rinovyx_phone_otp_challenges.tenant_id,
        rinovyx_phone_otp_challenges.user_id
      )
    );

  DROP POLICY IF EXISTS rinovyx_phone_otp_events_tenant_user_read_policy
    ON public.rinovyx_phone_otp_events;
  CREATE POLICY rinovyx_phone_otp_events_tenant_user_read_policy
    ON public.rinovyx_phone_otp_events FOR SELECT TO infinyx_app
    USING (
      rinovyx_phone_otp_events.tenant_id=current_setting('app.tenant_id',true)
      AND rinovyx_phone_otp_events.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      AND public.rinovyx_phone_otp_actor_is_active_owner_admin(
        rinovyx_phone_otp_events.tenant_id,
        rinovyx_phone_otp_events.user_id
      )
    );

  COMMENT ON FUNCTION public.rinovyx_phone_otp_actor_is_active_owner_admin(text,uuid) IS
    'SECURITY DEFINER membership predicate used by OTP RLS; application role has no direct tenant_memberships SELECT grant.';
`);

exports.down = () => {
  throw new Error('Migration 154 is forward-only: OTP RLS membership isolation is a security boundary.');
};
