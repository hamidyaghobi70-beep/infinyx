exports.shorthands = undefined;

/**
 * Restrict OTP challenge mutation to narrow database functions. The application
 * may read challenge metadata, but never the stored code digest or raw phone.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.rinovyx_constant_time_bytea_equal(bytea,bytea)') IS NOT NULL
       OR to_regprocedure('public.rinovyx_supersede_phone_otp_challenges(text,uuid,text)') IS NOT NULL
       OR to_regprocedure('public.rinovyx_set_phone_otp_delivery(text,uuid,uuid,text,text)') IS NOT NULL
       OR to_regprocedure('public.rinovyx_verify_phone_otp_challenge(text,uuid,uuid,text,bytea)') IS NOT NULL THEN
      RAISE EXCEPTION 'RINOVYX OTP database functions already exist; refusing unknown definitions';
    END IF;
    IF to_regclass('public.rinovyx_phone_otp_challenges') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_app') THEN
      RAISE EXCEPTION 'RINOVYX OTP challenge migration 152 is required';
    END IF;
  END;
  $preflight$;

  CREATE FUNCTION public.rinovyx_phone_otp_actor_authorized(requested_tenant_id text,requested_user_id uuid)
  RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path=pg_catalog,public SET row_security=off
  AS $function$
    SELECT requested_tenant_id IS NOT NULL AND requested_user_id IS NOT NULL
       AND current_setting('app.tenant_id',true) IS NOT DISTINCT FROM requested_tenant_id
       AND current_setting('app.user_id',true) IS NOT DISTINCT FROM requested_user_id::text
       AND EXISTS (SELECT 1 FROM public.tenant_memberships membership
         WHERE membership.tenant_id=requested_tenant_id AND membership.internal_user_id=requested_user_id
           AND membership.status='active' AND membership.role IN ('owner','admin'));
  $function$;

  DROP POLICY rinovyx_phone_otp_challenges_tenant_user_policy
    ON public.rinovyx_phone_otp_challenges;
  CREATE POLICY rinovyx_phone_otp_challenges_tenant_user_policy
    ON public.rinovyx_phone_otp_challenges FOR ALL TO infinyx_app
    USING (public.rinovyx_phone_otp_actor_authorized(tenant_id,user_id))
    WITH CHECK (public.rinovyx_phone_otp_actor_authorized(tenant_id,user_id));

  REVOKE ALL ON FUNCTION public.rinovyx_phone_otp_actor_authorized(text,uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_phone_otp_actor_authorized(text,uuid) TO infinyx_app;
  REVOKE UPDATE,SELECT,INSERT ON public.rinovyx_phone_otp_challenges FROM infinyx_app;
  GRANT INSERT (event_id,tenant_id,user_id,phone_fingerprint,purpose,code_digest,expires_at)
    ON public.rinovyx_phone_otp_challenges TO infinyx_app;
  GRANT SELECT (event_id,tenant_id,user_id,phone_fingerprint,purpose,delivery_status,
    provider_message_ref,verification_attempts,created_at,expires_at,verified_at,consumed_at,superseded_at)
    ON public.rinovyx_phone_otp_challenges TO infinyx_app;

  CREATE FUNCTION public.rinovyx_constant_time_bytea_equal(left_value bytea,right_value bytea)
  RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
  SET search_path=pg_catalog,public
  AS $function$
  DECLARE difference integer := 0; index_value integer;
  BEGIN
    IF octet_length(left_value) <> octet_length(right_value) THEN RETURN false; END IF;
    FOR index_value IN 0..octet_length(left_value)-1 LOOP
      difference := difference | (get_byte(left_value,index_value) # get_byte(right_value,index_value));
    END LOOP;
    RETURN difference=0;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_supersede_phone_otp_challenges(
    requested_tenant_id text,requested_user_id uuid,requested_purpose text
  ) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path=pg_catalog,public SET row_security=off
  AS $function$
  DECLARE affected integer;
  BEGIN
    IF requested_tenant_id IS NULL OR requested_user_id IS NULL
       OR current_setting('app.tenant_id',true) IS DISTINCT FROM requested_tenant_id
       OR current_setting('app.user_id',true) IS DISTINCT FROM requested_user_id::text
       OR requested_purpose IS DISTINCT FROM 'seller_deposit_terms'
       OR NOT EXISTS (SELECT 1 FROM public.tenant_memberships membership
         WHERE membership.tenant_id=requested_tenant_id AND membership.internal_user_id=requested_user_id
           AND membership.status='active' AND membership.role IN ('owner','admin')) THEN
      RAISE EXCEPTION 'RINOVYX OTP challenge scope denied' USING ERRCODE='42501';
    END IF;
    UPDATE public.rinovyx_phone_otp_challenges
       SET superseded_at=statement_timestamp()
     WHERE tenant_id=requested_tenant_id AND user_id=requested_user_id
       AND purpose=requested_purpose AND verified_at IS NULL AND superseded_at IS NULL;
    GET DIAGNOSTICS affected = ROW_COUNT;
    RETURN affected;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_set_phone_otp_delivery(
    requested_tenant_id text,requested_user_id uuid,requested_event_id uuid,
    requested_delivery_status text,requested_provider_message_ref text
  ) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path=pg_catalog,public SET row_security=off
  AS $function$
  DECLARE affected integer;
  BEGIN
    IF requested_tenant_id IS NULL OR requested_user_id IS NULL OR requested_event_id IS NULL
       OR current_setting('app.tenant_id',true) IS DISTINCT FROM requested_tenant_id
       OR current_setting('app.user_id',true) IS DISTINCT FROM requested_user_id::text
       OR requested_delivery_status IS NULL OR requested_delivery_status NOT IN ('accepted','rejected','unknown')
       OR (requested_provider_message_ref IS NOT NULL AND requested_provider_message_ref !~ '^[A-Za-z0-9._:-]{1,128}$')
       OR NOT EXISTS (SELECT 1 FROM public.tenant_memberships membership
         WHERE membership.tenant_id=requested_tenant_id AND membership.internal_user_id=requested_user_id
           AND membership.status='active' AND membership.role IN ('owner','admin')) THEN
      RAISE EXCEPTION 'RINOVYX OTP delivery update denied' USING ERRCODE='42501';
    END IF;
    UPDATE public.rinovyx_phone_otp_challenges
       SET delivery_status=requested_delivery_status,
           provider_message_ref=COALESCE(provider_message_ref,requested_provider_message_ref)
     WHERE event_id=requested_event_id AND tenant_id=requested_tenant_id AND user_id=requested_user_id
       AND verified_at IS NULL AND superseded_at IS NULL
       AND (delivery_status='pending' OR
            (delivery_status='unknown' AND requested_delivery_status IN ('accepted','rejected')));
    GET DIAGNOSTICS affected = ROW_COUNT;
    RETURN affected=1;
  END;
  $function$;

  CREATE FUNCTION public.rinovyx_verify_phone_otp_challenge(
    requested_tenant_id text,requested_user_id uuid,requested_event_id uuid,
    requested_phone_fingerprint text,requested_candidate_digest bytea
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path=pg_catalog,public SET row_security=off
  AS $function$
  DECLARE challenge_row record; phone_matches boolean := false; digest_matches boolean := false; proof_matches boolean := false; verified_time timestamptz;
  BEGIN
    IF requested_tenant_id IS NULL OR requested_user_id IS NULL OR requested_event_id IS NULL
       OR current_setting('app.tenant_id',true) IS DISTINCT FROM requested_tenant_id
       OR current_setting('app.user_id',true) IS DISTINCT FROM requested_user_id::text
       OR NOT EXISTS (SELECT 1 FROM public.tenant_memberships membership
         WHERE membership.tenant_id=requested_tenant_id AND membership.internal_user_id=requested_user_id
           AND membership.status='active' AND membership.role IN ('owner','admin')) THEN
      RAISE EXCEPTION 'RINOVYX OTP verification scope denied' USING ERRCODE='42501';
    END IF;
    SELECT event_id,tenant_id,user_id,phone_fingerprint,code_digest,delivery_status,
           verification_attempts,expires_at,verified_at,consumed_at,superseded_at
      INTO challenge_row
      FROM public.rinovyx_phone_otp_challenges
     WHERE event_id=requested_event_id AND tenant_id=requested_tenant_id AND user_id=requested_user_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('verified',false);
    END IF;
    IF challenge_row.verified_at IS NOT NULL OR challenge_row.consumed_at IS NOT NULL
       OR challenge_row.superseded_at IS NOT NULL OR challenge_row.delivery_status NOT IN ('accepted','unknown')
       OR challenge_row.verification_attempts >= 5 OR challenge_row.expires_at <= clock_timestamp() THEN
      RETURN jsonb_build_object('verified',false);
    END IF;
    IF requested_phone_fingerprint ~ '^[a-f0-9]{64}$' AND requested_candidate_digest IS NOT NULL
       AND octet_length(requested_candidate_digest)=32 THEN
      phone_matches := public.rinovyx_constant_time_bytea_equal(
        decode(requested_phone_fingerprint,'hex'),decode(challenge_row.phone_fingerprint,'hex'));
      digest_matches := public.rinovyx_constant_time_bytea_equal(requested_candidate_digest,challenge_row.code_digest);
      proof_matches := phone_matches AND digest_matches;
    END IF;
    IF NOT proof_matches THEN
      UPDATE public.rinovyx_phone_otp_challenges
         SET verification_attempts=verification_attempts+1,
             superseded_at=CASE WHEN verification_attempts+1 >= 5 THEN statement_timestamp() ELSE superseded_at END
       WHERE event_id=requested_event_id;
      RETURN jsonb_build_object('verified',false);
    END IF;
    verified_time := date_trunc('milliseconds',clock_timestamp());
    UPDATE public.rinovyx_phone_otp_challenges
       SET verified_at=verified_time,consumed_at=verified_time
     WHERE event_id=requested_event_id;
    RETURN jsonb_build_object('verified',true,'verifiedAt',verified_time);
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_constant_time_bytea_equal(bytea,bytea) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_supersede_phone_otp_challenges(text,uuid,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_set_phone_otp_delivery(text,uuid,uuid,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.rinovyx_verify_phone_otp_challenge(text,uuid,uuid,text,bytea) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_supersede_phone_otp_challenges(text,uuid,text) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.rinovyx_set_phone_otp_delivery(text,uuid,uuid,text,text) TO infinyx_app;
  GRANT EXECUTE ON FUNCTION public.rinovyx_verify_phone_otp_challenge(text,uuid,uuid,text,bytea) TO infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 153 is forward-only: narrowing OTP mutation privileges is a security boundary.');
};