exports.shorthands = undefined;

/**
 * Durable, tenant-bound seller phone OTP challenges and immutable audit events.
 * The phone value itself is not stored; only its keyed HMAC fingerprint is retained.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regclass('public.rinovyx_phone_otp_challenges') IS NOT NULL
       OR to_regclass('public.rinovyx_phone_otp_events') IS NOT NULL
       OR to_regprocedure('public.reject_rinovyx_phone_otp_mutation()') IS NOT NULL
       OR to_regprocedure('public.validate_rinovyx_phone_otp_acceptance()') IS NOT NULL THEN
      RAISE EXCEPTION 'RINOVYX phone OTP objects already exist; refusing unknown schema';
    END IF;
    IF to_regclass('public.rinovyx_store_deposit_terms_acceptances') IS NULL
       OR to_regclass('public.tenant_memberships') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_app') THEN
      RAISE EXCEPTION 'RINOVYX phone OTP prerequisites are missing';
    END IF;
  END;
  $preflight$;

  CREATE TABLE public.rinovyx_phone_otp_challenges (
    event_id uuid PRIMARY KEY,
    tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    phone_fingerprint varchar(64) NOT NULL CHECK (phone_fingerprint ~ '^[a-f0-9]{64}$'),
    purpose varchar(40) NOT NULL CHECK (purpose='seller_deposit_terms'),
    code_digest bytea NOT NULL CHECK (octet_length(code_digest)=32),
    delivery_status varchar(16) NOT NULL DEFAULT 'pending'
      CHECK (delivery_status IN ('pending','accepted','rejected','unknown')),
    provider_message_ref varchar(128)
      CHECK (provider_message_ref IS NULL OR provider_message_ref ~ '^[A-Za-z0-9._:-]{1,128}$'),
    verification_attempts smallint NOT NULL DEFAULT 0 CHECK (verification_attempts BETWEEN 0 AND 5),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    verified_at timestamptz,
    consumed_at timestamptz,
    superseded_at timestamptz,
    CONSTRAINT rinovyx_phone_otp_expiry_check
      CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
    CONSTRAINT rinovyx_phone_otp_verified_check
      CHECK ((verified_at IS NULL AND consumed_at IS NULL) OR
             (verified_at IS NOT NULL AND consumed_at=verified_at AND
              verified_at >= created_at AND verified_at < expires_at)),
    CONSTRAINT rinovyx_phone_otp_terminal_state_check
      CHECK (NOT (verified_at IS NOT NULL AND superseded_at IS NOT NULL)),
    CONSTRAINT rinovyx_phone_otp_superseded_check
      CHECK (superseded_at IS NULL OR superseded_at >= created_at),
    CONSTRAINT rinovyx_phone_otp_tenant_event_unique UNIQUE (tenant_id,event_id)
  );

  CREATE UNIQUE INDEX rinovyx_phone_otp_one_active_challenge_idx
    ON public.rinovyx_phone_otp_challenges(tenant_id,user_id,purpose)
    WHERE verified_at IS NULL AND superseded_at IS NULL;
  CREATE INDEX rinovyx_phone_otp_expiry_idx
    ON public.rinovyx_phone_otp_challenges(expires_at) WHERE verified_at IS NULL AND superseded_at IS NULL;

  CREATE TABLE public.rinovyx_phone_otp_events (
    audit_event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    challenge_event_id uuid NOT NULL REFERENCES public.rinovyx_phone_otp_challenges(event_id) ON DELETE RESTRICT,
    tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    event_type varchar(32) NOT NULL CHECK (event_type IN
      ('challenge_created','delivery_accepted','delivery_rejected','delivery_unknown',
       'verification_failed','verified','superseded')),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_phone_otp_event_subject_fk
      FOREIGN KEY (tenant_id,challenge_event_id)
      REFERENCES public.rinovyx_phone_otp_challenges(tenant_id,event_id) ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_phone_otp_events_subject_idx
    ON public.rinovyx_phone_otp_events(tenant_id,user_id,occurred_at);

  ALTER TABLE public.rinovyx_phone_otp_challenges ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_phone_otp_challenges FORCE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_phone_otp_events ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_phone_otp_events FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.rinovyx_phone_otp_challenges,public.rinovyx_phone_otp_events FROM PUBLIC;
  GRANT SELECT,INSERT,UPDATE ON public.rinovyx_phone_otp_challenges TO infinyx_app;
  GRANT SELECT ON public.rinovyx_phone_otp_events TO infinyx_app;

  CREATE POLICY rinovyx_phone_otp_challenges_tenant_user_policy
    ON public.rinovyx_phone_otp_challenges FOR ALL TO infinyx_app
    USING (tenant_id=current_setting('app.tenant_id',true)
       AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
       AND EXISTS (SELECT 1 FROM public.tenant_memberships membership
         WHERE membership.tenant_id=rinovyx_phone_otp_challenges.tenant_id AND membership.internal_user_id=rinovyx_phone_otp_challenges.user_id
           AND membership.status='active' AND membership.role IN ('owner','admin')))
    WITH CHECK (tenant_id=current_setting('app.tenant_id',true)
       AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
       AND EXISTS (SELECT 1 FROM public.tenant_memberships membership
         WHERE membership.tenant_id=rinovyx_phone_otp_challenges.tenant_id AND membership.internal_user_id=rinovyx_phone_otp_challenges.user_id
           AND membership.status='active' AND membership.role IN ('owner','admin')));

  CREATE POLICY rinovyx_phone_otp_events_tenant_user_read_policy
    ON public.rinovyx_phone_otp_events FOR SELECT TO infinyx_app
    USING (tenant_id=current_setting('app.tenant_id',true)
       AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);

  CREATE FUNCTION public.reject_rinovyx_phone_otp_mutation()
  RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public
  AS $function$
  BEGIN
    IF TG_OP='DELETE' THEN
      RAISE EXCEPTION 'RINOVYX phone OTP challenge evidence is retained' USING ERRCODE='23514';
    END IF;
    IF NEW.event_id IS DISTINCT FROM OLD.event_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.phone_fingerprint IS DISTINCT FROM OLD.phone_fingerprint
       OR NEW.purpose IS DISTINCT FROM OLD.purpose OR NEW.code_digest IS DISTINCT FROM OLD.code_digest
       OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
       OR NEW.verification_attempts NOT IN (OLD.verification_attempts,OLD.verification_attempts+1)
       OR NEW.verification_attempts > 5
       OR (OLD.verified_at IS NOT NULL AND NEW IS DISTINCT FROM OLD)
       OR (OLD.superseded_at IS NOT NULL AND NEW IS DISTINCT FROM OLD)
       OR (OLD.verified_at IS NULL AND NEW.verified_at IS NOT NULL AND
           (NEW.consumed_at IS DISTINCT FROM NEW.verified_at OR NEW.verified_at < OLD.created_at OR NEW.verified_at >= OLD.expires_at OR NEW.verified_at > clock_timestamp()))
       OR (OLD.verified_at IS NOT NULL AND NEW.verified_at IS DISTINCT FROM OLD.verified_at)
       OR (OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS DISTINCT FROM OLD.superseded_at)
       OR (OLD.delivery_status IN ('accepted','rejected') AND NEW.delivery_status IS DISTINCT FROM OLD.delivery_status)
       OR (OLD.delivery_status='unknown' AND NEW.delivery_status NOT IN ('unknown','accepted','rejected'))
       OR (OLD.provider_message_ref IS NOT NULL AND NEW.provider_message_ref IS DISTINCT FROM OLD.provider_message_ref)
       OR (NEW.superseded_at IS NOT NULL AND OLD.superseded_at IS NULL AND (NEW.verified_at IS NOT NULL OR NEW.superseded_at > clock_timestamp())) THEN
      RAISE EXCEPTION 'Invalid RINOVYX phone OTP challenge transition' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END;
  $function$;

  CREATE TRIGGER rinovyx_phone_otp_challenge_mutation_guard
    BEFORE UPDATE OR DELETE ON public.rinovyx_phone_otp_challenges
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_phone_otp_mutation();

  CREATE FUNCTION public.reject_rinovyx_phone_otp_event_mutation()
  RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public
  AS $function$
  BEGIN RAISE EXCEPTION 'RINOVYX phone OTP audit events are append-only' USING ERRCODE='23514'; END;
  $function$;
  CREATE TRIGGER rinovyx_phone_otp_event_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_phone_otp_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_phone_otp_event_mutation();

  CREATE FUNCTION public.record_rinovyx_phone_otp_audit_event()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path=pg_catalog,public SET row_security=off
  AS $function$
  DECLARE audit_type text;
  BEGIN
    IF TG_OP='INSERT' THEN
      INSERT INTO public.rinovyx_phone_otp_events(challenge_event_id,tenant_id,user_id,event_type)
      VALUES(NEW.event_id,NEW.tenant_id,NEW.user_id,'challenge_created');
    ELSE
      IF NEW.delivery_status IS DISTINCT FROM OLD.delivery_status THEN
        audit_type:=CASE NEW.delivery_status WHEN 'accepted' THEN 'delivery_accepted' WHEN 'rejected' THEN 'delivery_rejected' ELSE 'delivery_unknown' END;
        INSERT INTO public.rinovyx_phone_otp_events(challenge_event_id,tenant_id,user_id,event_type) VALUES(NEW.event_id,NEW.tenant_id,NEW.user_id,audit_type);
      END IF;
      IF NEW.verification_attempts=OLD.verification_attempts+1 THEN
        INSERT INTO public.rinovyx_phone_otp_events(challenge_event_id,tenant_id,user_id,event_type) VALUES(NEW.event_id,NEW.tenant_id,NEW.user_id,'verification_failed');
      END IF;
      IF NEW.verified_at IS DISTINCT FROM OLD.verified_at AND NEW.verified_at IS NOT NULL THEN
        INSERT INTO public.rinovyx_phone_otp_events(challenge_event_id,tenant_id,user_id,event_type) VALUES(NEW.event_id,NEW.tenant_id,NEW.user_id,'verified');
      END IF;
      IF NEW.superseded_at IS DISTINCT FROM OLD.superseded_at AND NEW.superseded_at IS NOT NULL THEN
        INSERT INTO public.rinovyx_phone_otp_events(challenge_event_id,tenant_id,user_id,event_type) VALUES(NEW.event_id,NEW.tenant_id,NEW.user_id,'superseded');
      END IF;
    END IF;
    RETURN NEW;
  END;
  $function$;
  CREATE TRIGGER rinovyx_phone_otp_audit_event
    AFTER INSERT OR UPDATE ON public.rinovyx_phone_otp_challenges
    FOR EACH ROW EXECUTE FUNCTION public.record_rinovyx_phone_otp_audit_event();

  CREATE FUNCTION public.validate_rinovyx_phone_otp_acceptance()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path=pg_catalog,public SET row_security=off
  AS $function$
  DECLARE verified_challenge record;
  BEGIN
    IF NEW.otp_event_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Seller deposit terms require a verified phone OTP event' USING ERRCODE='23514';
    END IF;
    SELECT tenant_id,user_id,phone_fingerprint,purpose,verified_at,consumed_at,superseded_at
      INTO verified_challenge
      FROM public.rinovyx_phone_otp_challenges
     WHERE event_id=NEW.otp_event_id::uuid
     FOR SHARE;
    IF NOT FOUND OR verified_challenge.tenant_id IS DISTINCT FROM NEW.tenant_id
       OR verified_challenge.user_id IS DISTINCT FROM NEW.accepted_by_user_id
       OR verified_challenge.phone_fingerprint IS DISTINCT FROM NEW.verified_phone_sha256
       OR verified_challenge.purpose IS DISTINCT FROM 'seller_deposit_terms'
       OR verified_challenge.verified_at IS NULL
       OR verified_challenge.consumed_at IS DISTINCT FROM verified_challenge.verified_at
       OR verified_challenge.superseded_at IS NOT NULL
       OR verified_challenge.verified_at IS DISTINCT FROM NEW.phone_verified_at
       OR verified_challenge.verified_at > NEW.accepted_at
       OR verified_challenge.verified_at < NEW.accepted_at - interval '10 minutes' THEN
      RAISE EXCEPTION 'Seller deposit terms require a recent, tenant-bound, single-use verified phone challenge' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END;
  $function$;
  CREATE TRIGGER rinovyx_deposit_terms_require_verified_phone_otp
    BEFORE INSERT ON public.rinovyx_store_deposit_terms_acceptances
    FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_phone_otp_acceptance();

  COMMENT ON COLUMN public.rinovyx_store_deposit_terms_acceptances.verified_phone_sha256 IS
    'Compatibility field name; V1 stores the dedicated-key HMAC-SHA-256 phone fingerprint, never a plain hash.';
  COMMENT ON COLUMN public.rinovyx_phone_otp_challenges.phone_fingerprint IS
    'HMAC-SHA-256 fingerprint using a dedicated runtime key; raw phone numbers are not persisted.';
  COMMENT ON COLUMN public.rinovyx_phone_otp_challenges.code_digest IS
    'HMAC-SHA-256 digest bound to challenge, tenant, user, phone and purpose; plaintext OTP is never persisted.';
`);

exports.down = () => {
  throw new Error('Migration 152 is forward-only: OTP verification and seller-consent evidence must remain auditable.');
};