exports.shorthands = undefined;

/**
 * A valid OTP proves phone possession even when provider-delivery persistence
 * is uncertain. Only a definite provider rejection blocks verification.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.rinovyx_verify_phone_otp_challenge(text,uuid,uuid,text,bytea)') IS NULL THEN
      RAISE EXCEPTION 'RINOVYX phone OTP verifier from migration 153 is required';
    END IF;
  END;
  $preflight$;

  CREATE OR REPLACE FUNCTION public.rinovyx_verify_phone_otp_challenge(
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
    -- A pending provider status can mean the SMS send succeeded but its DB status
    -- update failed. The valid OTP itself is the proof; only explicit rejection blocks it.
    IF challenge_row.verified_at IS NOT NULL OR challenge_row.consumed_at IS NOT NULL
       OR challenge_row.superseded_at IS NOT NULL OR challenge_row.delivery_status='rejected'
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

  COMMENT ON FUNCTION public.rinovyx_verify_phone_otp_challenge(text,uuid,uuid,text,bytea) IS
    'Verifies one-time HMAC OTP proof. A pending provider status is not a rejection; only explicit provider rejection blocks a valid code.';
`);

exports.down = () => {
  throw new Error('Migration 155 is forward-only: OTP proof verification must remain safe under uncertain provider delivery.');
};
