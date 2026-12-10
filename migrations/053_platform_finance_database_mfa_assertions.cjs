exports.up = pgm => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

    DO $finance_mfa_preflight$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
          FROM pg_catalog.pg_extension extension
          JOIN pg_catalog.pg_namespace namespace
            ON namespace.oid = extension.extnamespace
         WHERE extension.extname = 'pgcrypto'
           AND namespace.nspname = 'public'
      ) THEN
        RAISE EXCEPTION 'pgcrypto must be installed in public for finance MFA verification';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
         WHERE rolname = 'infinyx_platform_finance_executor'
           AND rolcanlogin = false AND rolbypassrls = true
      ) THEN
        RAISE EXCEPTION 'Expected protected platform finance executor role is missing or unsafe';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
         WHERE rolname = 'infinyx_platform_finance_api'
           AND rolcanlogin = false AND rolbypassrls = false
      ) THEN
        RAISE EXCEPTION 'Expected platform finance API group role is missing or unsafe';
      END IF;
    END;
    $finance_mfa_preflight$;

    CREATE TABLE public.platform_finance_mfa_signing_keys (
      key_id varchar(64) PRIMARY KEY,
      secret_key bytea NOT NULL,
      not_before timestamptz NOT NULL DEFAULT clock_timestamp(),
      not_after timestamptz,
      revoked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT platform_finance_mfa_key_id_check
        CHECK (key_id ~ '^[A-Za-z0-9._-]{1,64}$'),
      CONSTRAINT platform_finance_mfa_key_length_check
        CHECK (octet_length(secret_key) = 32),
      CONSTRAINT platform_finance_mfa_key_window_check
        CHECK (not_after IS NULL OR not_after > not_before)
    );
    ALTER TABLE public.platform_finance_mfa_signing_keys
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON TABLE public.platform_finance_mfa_signing_keys
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    CREATE TABLE public.platform_finance_mfa_assertion_uses (
      jti uuid PRIMARY KEY,
      actor_user_id uuid NOT NULL,
      permission_key varchar(128) NOT NULL,
      operation varchar(128) NOT NULL,
      resource_id uuid,
      transaction_id xid8 NOT NULL,
      backend_pid integer NOT NULL,
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT platform_finance_mfa_assertion_pid_check
        CHECK (backend_pid > 0),
      CONSTRAINT platform_finance_mfa_assertion_permission_check
        CHECK (permission_key IN (
          'platform.finance.settlement.read',
          'platform.finance.payment.read',
          'platform.finance.payment.verify',
          'platform.finance.payment.reject',
          'platform.finance.buyer.payment.read',
          'platform.finance.buyer.payment.verify',
          'platform.finance.buyer.payment.reject'
        )),
      CONSTRAINT platform_finance_mfa_assertion_operation_check
        CHECK (operation ~ '^[a-z][a-z0-9_.:-]{0,127}$')
    );
    CREATE INDEX platform_finance_mfa_assertion_expiry_idx
      ON public.platform_finance_mfa_assertion_uses (expires_at);
    ALTER TABLE public.platform_finance_mfa_assertion_uses
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON TABLE public.platform_finance_mfa_assertion_uses
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    GRANT SELECT (
      session_id_hash, user_id, issuer, subject, revoked_at,
      idle_expires_at, absolute_expires_at, identity_lifecycle_version,
      user_session_security_generation
    ) ON public.web_sessions TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.lock_active_external_identity_lifecycle(uuid, text, text)
      TO infinyx_platform_finance_executor;

    CREATE FUNCTION public.platform_finance_mfa_signature_matches(
      p_expected bytea,
      p_supplied bytea
    )
    RETURNS boolean
    LANGUAGE plpgsql
    IMMUTABLE
    STRICT
    SET search_path = pg_catalog
    AS $function$
    DECLARE mismatch integer := 0;
      position integer;
    BEGIN
      IF octet_length(p_expected) <> 32 OR octet_length(p_supplied) <> 32 THEN
        RETURN false;
      END IF;
      FOR position IN 0..31 LOOP
        mismatch := mismatch | (get_byte(p_expected, position) # get_byte(p_supplied, position));
      END LOOP;
      RETURN mismatch = 0;
    END;
    $function$;
    ALTER FUNCTION public.platform_finance_mfa_signature_matches(bytea, bytea)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_finance_mfa_signature_matches(bytea, bytea)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_finance_mfa_verify_assertion(
      p_payload text,
      p_signature text,
      p_actor_user_id uuid,
      p_permission text,
      p_operation text,
      p_resource_id uuid
    )
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE claims jsonb;
      signing_key bytea;
      expected_signature bytea;
      supplied_signature bytea;
      session_hash bytea;
      assertion_id uuid;
      auth_time bigint;
      issued_at bigint;
      expires_at bigint;
      current_epoch bigint;
      active_session boolean;
    BEGIN
      IF p_payload IS NULL OR octet_length(p_payload) < 2 OR octet_length(p_payload) > 4096
         OR p_signature IS NULL OR p_signature !~ '^[A-Za-z0-9_-]{43}$'
         OR p_actor_user_id IS NULL
         OR p_permission NOT IN (
           'platform.finance.settlement.read',
           'platform.finance.payment.read',
           'platform.finance.payment.verify',
           'platform.finance.payment.reject',
           'platform.finance.buyer.payment.read',
           'platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject'
         )
         OR p_operation IS NULL OR p_operation !~ '^[a-z][a-z0-9_.:-]{0,127}$' THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      BEGIN
        claims := p_payload::jsonb;
        IF jsonb_typeof(claims) IS DISTINCT FROM 'object'
           OR jsonb_typeof(claims->'v') IS DISTINCT FROM 'number'
           OR jsonb_typeof(claims->'auth_time') IS DISTINCT FROM 'number'
           OR jsonb_typeof(claims->'iat') IS DISTINCT FROM 'number'
           OR jsonb_typeof(claims->'exp') IS DISTINCT FROM 'number'
           OR jsonb_typeof(claims->'api_audience') IS DISTINCT FROM 'array'
           OR jsonb_typeof(claims->'amr') IS DISTINCT FROM 'array'
           OR COALESCE(claims->>'auth_time', '') !~ '^[0-9]{1,12}
          RAISE EXCEPTION 'Invalid claims';
        END IF;
        assertion_id := (claims->>'jti')::uuid;
        auth_time := (claims->>'auth_time')::bigint;
        issued_at := (claims->>'iat')::bigint;
        expires_at := (claims->>'exp')::bigint;
        session_hash := decode(claims->>'session_binding', 'hex');
        supplied_signature := decode(translate(p_signature, '-_', '+/') || '=', 'base64');
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END;

      IF claims->>'v' IS DISTINCT FROM '1'
         OR claims->>'iss' IS DISTINCT FROM 'infinyx-platform-finance-api'
         OR claims->>'aud' IS DISTINCT FROM 'infinyx-platform-finance-db'
         OR claims->>'user_id' IS DISTINCT FROM p_actor_user_id::text
         OR claims->>'permission' IS DISTINCT FROM p_permission
         OR claims->>'operation' IS DISTINCT FROM p_operation
         OR claims->>'resource_id' IS DISTINCT FROM p_resource_id::text
         OR claims->>'xid' IS DISTINCT FROM pg_current_xact_id()::text
         OR claims->>'pid' IS DISTINCT FROM pg_backend_pid()::text
         OR COALESCE(claims->>'session_binding', '') !~ '^[a-f0-9]{64}
         OR octet_length(session_hash) <> 32
         OR COALESCE(claims->>'oidc_issuer', '') = ''
         OR COALESCE(claims->>'oidc_subject', '') = ''
         OR COALESCE(claims->>'acr', '') = ''
         OR jsonb_array_length(claims->'api_audience') NOT BETWEEN 1 AND 8
         OR jsonb_array_length(claims->'amr') NOT BETWEEN 1 AND 16
         OR lower(NULLIF(current_setting('app.user_id', true), '')) IS DISTINCT FROM lower(p_actor_user_id::text) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT key.secret_key
        INTO signing_key
        FROM public.platform_finance_mfa_signing_keys AS signing_key_row
       WHERE signing_key_row.key_id = claims->>'kid'
         AND signing_key_row.revoked_at IS NULL
         AND signing_key_row.not_before <= clock_timestamp()
         AND (signing_key_row.not_after IS NULL OR signing_key_row.not_after > clock_timestamp());
      IF signing_key IS NULL THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      expected_signature := public.hmac(convert_to(p_payload, 'UTF8'), signing_key, 'sha256');
      IF NOT public.platform_finance_mfa_signature_matches(expected_signature, supplied_signature) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      current_epoch := floor(extract(epoch FROM clock_timestamp()))::bigint;
      IF auth_time < 1 OR auth_time > current_epoch
         OR current_epoch - auth_time > 900
         OR issued_at > current_epoch + 5
         OR issued_at < auth_time
         OR expires_at <= current_epoch
         OR expires_at <= issued_at
         OR expires_at - issued_at > 30
         OR expires_at > auth_time + 900 THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT EXISTS (
        SELECT 1
          FROM public.web_sessions AS session
          JOIN public.user_account_security AS account
            ON account.user_id = session.user_id
          JOIN LATERAL public.lock_active_external_identity_lifecycle(
            session.user_id, session.issuer, session.subject
          ) AS lifecycle
            ON lifecycle.version = session.identity_lifecycle_version
           AND lifecycle.session_security_generation = session.user_session_security_generation
         WHERE session.session_id_hash = session_hash
           AND session.user_id = p_actor_user_id
           AND session.issuer = claims->>'oidc_issuer'
           AND session.subject = claims->>'oidc_subject'
           AND session.revoked_at IS NULL
           AND session.idle_expires_at > clock_timestamp()
           AND session.absolute_expires_at > clock_timestamp()
           AND account.status = 'active'
      ) INTO active_session;
      IF NOT active_session THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.platform_finance_mfa_assertion_uses (
        jti, actor_user_id, permission_key, operation, resource_id,
        transaction_id, backend_pid, expires_at
      ) VALUES (
        assertion_id, p_actor_user_id, p_permission, p_operation, p_resource_id,
        pg_current_xact_id(), pg_backend_pid(), to_timestamp(expires_at)
      )
      ON CONFLICT (jti) DO NOTHING;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;
    END;
    $function$;
    ALTER FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    -- Retain the original SECURITY DEFINER bodies as executor-only inner
    -- functions. The public finance entry points below become assertion gates.
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid)
      RENAME TO platform_verify_payment_unchecked_v1;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text)
      RENAME TO platform_reject_payment_unchecked_v1;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid)
      RENAME TO platform_list_payment_submissions_unchecked_v1;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid)
      RENAME TO platform_get_payment_submission_unchecked_v1;
    ALTER FUNCTION public.platform_list_settlements(uuid)
      RENAME TO platform_list_settlements_unchecked_v1;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      RENAME TO platform_list_seller_payment_instructions_unchecked_v1;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text)
      RENAME TO platform_review_seller_payment_instruction_unchecked_v1;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      RENAME TO platform_list_buyer_payment_receipts_unchecked_v1;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid)
      RENAME TO platform_get_buyer_receipt_content_ref_unchecked_v1;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)
      RENAME TO platform_review_buyer_payment_receipt_unchecked_v1;

    REVOKE ALL ON FUNCTION public.platform_verify_payment_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_reject_payment_unchecked_v1(uuid, uuid, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_settlements_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction_unchecked_v1(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt_unchecked_v1(uuid, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_verify_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.verify', 'platform_verify_payment', p_payment_submission_id
      );
      RETURN public.platform_verify_payment_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_reject_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid, p_rejection_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.reject', 'platform_reject_payment', p_payment_submission_id
      );
      RETURN public.platform_reject_payment_unchecked_v1(
        p_actor_user_id, p_payment_submission_id, p_rejection_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_payment_submissions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_list_payment_submissions', NULL
      );
      RETURN public.platform_list_payment_submissions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_payment_submission(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_get_payment_submission', p_payment_submission_id
      );
      RETURN public.platform_get_payment_submission_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_settlements(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.settlement.read', 'platform_list_settlements', NULL
      );
      RETURN public.platform_list_settlements_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_settlements(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_settlements(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_seller_payment_instructions', NULL
      );
      RETURN public.platform_list_seller_payment_instructions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid, p_decision text, p_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_seller_payment_instruction.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_seller_payment_instruction.reject';
      ELSE
        RAISE EXCEPTION 'Invalid payment instruction decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_payment_instruction_id
      );
      RETURN public.platform_review_seller_payment_instruction_unchecked_v1(
        p_actor_user_id, p_payment_instruction_id, p_decision, p_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_buyer_payment_receipts(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_buyer_payment_receipts', NULL
      );
      RETURN public.platform_list_buyer_payment_receipts_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_buyer_receipt_content_ref(
      p_actor_user_id uuid, p_receipt_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_get_buyer_receipt_content_ref', p_receipt_id
      );
      RETURN public.platform_get_buyer_receipt_content_ref_unchecked_v1(p_actor_user_id, p_receipt_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_buyer_payment_receipt(
      p_actor_user_id uuid, p_receipt_id uuid, p_decision text, p_reason text,
      p_correlation_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_buyer_payment_receipt.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_buyer_payment_receipt.reject';
      ELSE
        RAISE EXCEPTION 'Invalid buyer receipt decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_receipt_id
      );
      RETURN public.platform_review_buyer_payment_receipt_unchecked_v1(
        p_actor_user_id, p_receipt_id, p_decision, p_reason, p_correlation_id
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      TO infinyx_platform_finance_api;

    DO $finance_mfa_acl$
    BEGIN
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_app',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'MFA verifier must remain inaccessible to application and finance login roles';
      END IF;
      IF has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_signing_keys', 'SELECT')
         OR has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_assertion_uses', 'SELECT') THEN
        RAISE EXCEPTION 'Finance API role must not read MFA key or replay tables';
      END IF;
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_payment_submissions_unchecked_v1(uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'Finance API role retains access to unchecked finance functions';
      END IF;
    END;
    $finance_mfa_acl$;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 053 is forward-only: reverting would re-expose direct SQL finance entry points without database-verifiable MFA.'
  );
};

         OR octet_length(session_hash) <> 32
         OR COALESCE(claims->>'oidc_issuer', '') = ''
         OR COALESCE(claims->>'oidc_subject', '') = ''
         OR COALESCE(claims->>'acr', '') = ''
         OR jsonb_array_length(claims->'api_audience') NOT BETWEEN 1 AND 8
         OR jsonb_array_length(claims->'amr') NOT BETWEEN 1 AND 16
         OR lower(NULLIF(current_setting('app.user_id', true), '')) IS DISTINCT FROM lower(p_actor_user_id::text) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT key.secret_key
        INTO signing_key
        FROM public.platform_finance_mfa_signing_keys AS signing_key_row
       WHERE signing_key_row.key_id = claims->>'kid'
         AND signing_key_row.revoked_at IS NULL
         AND signing_key_row.not_before <= clock_timestamp()
         AND (signing_key_row.not_after IS NULL OR signing_key_row.not_after > clock_timestamp());
      IF signing_key IS NULL THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      expected_signature := public.hmac(convert_to(p_payload, 'UTF8'), signing_key, 'sha256');
      IF NOT public.platform_finance_mfa_signature_matches(expected_signature, supplied_signature) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      current_epoch := floor(extract(epoch FROM clock_timestamp()))::bigint;
      IF auth_time < 1 OR auth_time > current_epoch
         OR current_epoch - auth_time > 900
         OR issued_at > current_epoch + 5
         OR issued_at < auth_time
         OR expires_at <= current_epoch
         OR expires_at <= issued_at
         OR expires_at - issued_at > 30
         OR expires_at > auth_time + 900 THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT EXISTS (
        SELECT 1
          FROM public.web_sessions AS session
          JOIN public.user_account_security AS account
            ON account.user_id = session.user_id
          JOIN LATERAL public.lock_active_external_identity_lifecycle(
            session.user_id, session.issuer, session.subject
          ) AS lifecycle
            ON lifecycle.version = session.identity_lifecycle_version
           AND lifecycle.session_security_generation = session.user_session_security_generation
         WHERE session.session_id_hash = session_hash
           AND session.user_id = p_actor_user_id
           AND session.issuer = claims->>'oidc_issuer'
           AND session.subject = claims->>'oidc_subject'
           AND session.revoked_at IS NULL
           AND session.idle_expires_at > clock_timestamp()
           AND session.absolute_expires_at > clock_timestamp()
           AND account.status = 'active'
      ) INTO active_session;
      IF NOT active_session THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.platform_finance_mfa_assertion_uses (
        jti, actor_user_id, permission_key, operation, resource_id,
        transaction_id, backend_pid, expires_at
      ) VALUES (
        assertion_id, p_actor_user_id, p_permission, p_operation, p_resource_id,
        pg_current_xact_id(), pg_backend_pid(), to_timestamp(expires_at)
      )
      ON CONFLICT (jti) DO NOTHING;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;
    END;
    $function$;
    ALTER FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    -- Retain the original SECURITY DEFINER bodies as executor-only inner
    -- functions. The public finance entry points below become assertion gates.
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid)
      RENAME TO platform_verify_payment_unchecked_v1;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text)
      RENAME TO platform_reject_payment_unchecked_v1;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid)
      RENAME TO platform_list_payment_submissions_unchecked_v1;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid)
      RENAME TO platform_get_payment_submission_unchecked_v1;
    ALTER FUNCTION public.platform_list_settlements(uuid)
      RENAME TO platform_list_settlements_unchecked_v1;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      RENAME TO platform_list_seller_payment_instructions_unchecked_v1;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text)
      RENAME TO platform_review_seller_payment_instruction_unchecked_v1;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      RENAME TO platform_list_buyer_payment_receipts_unchecked_v1;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid)
      RENAME TO platform_get_buyer_receipt_content_ref_unchecked_v1;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)
      RENAME TO platform_review_buyer_payment_receipt_unchecked_v1;

    REVOKE ALL ON FUNCTION public.platform_verify_payment_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_reject_payment_unchecked_v1(uuid, uuid, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_settlements_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction_unchecked_v1(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt_unchecked_v1(uuid, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_verify_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.verify', 'platform_verify_payment', p_payment_submission_id
      );
      RETURN public.platform_verify_payment_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_reject_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid, p_rejection_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.reject', 'platform_reject_payment', p_payment_submission_id
      );
      RETURN public.platform_reject_payment_unchecked_v1(
        p_actor_user_id, p_payment_submission_id, p_rejection_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_payment_submissions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_list_payment_submissions', NULL
      );
      RETURN public.platform_list_payment_submissions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_payment_submission(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_get_payment_submission', p_payment_submission_id
      );
      RETURN public.platform_get_payment_submission_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_settlements(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.settlement.read', 'platform_list_settlements', NULL
      );
      RETURN public.platform_list_settlements_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_settlements(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_settlements(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_seller_payment_instructions', NULL
      );
      RETURN public.platform_list_seller_payment_instructions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid, p_decision text, p_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_seller_payment_instruction.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_seller_payment_instruction.reject';
      ELSE
        RAISE EXCEPTION 'Invalid payment instruction decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_payment_instruction_id
      );
      RETURN public.platform_review_seller_payment_instruction_unchecked_v1(
        p_actor_user_id, p_payment_instruction_id, p_decision, p_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_buyer_payment_receipts(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_buyer_payment_receipts', NULL
      );
      RETURN public.platform_list_buyer_payment_receipts_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_buyer_receipt_content_ref(
      p_actor_user_id uuid, p_receipt_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_get_buyer_receipt_content_ref', p_receipt_id
      );
      RETURN public.platform_get_buyer_receipt_content_ref_unchecked_v1(p_actor_user_id, p_receipt_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_buyer_payment_receipt(
      p_actor_user_id uuid, p_receipt_id uuid, p_decision text, p_reason text,
      p_correlation_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_buyer_payment_receipt.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_buyer_payment_receipt.reject';
      ELSE
        RAISE EXCEPTION 'Invalid buyer receipt decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_receipt_id
      );
      RETURN public.platform_review_buyer_payment_receipt_unchecked_v1(
        p_actor_user_id, p_receipt_id, p_decision, p_reason, p_correlation_id
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      TO infinyx_platform_finance_api;

    DO $finance_mfa_acl$
    BEGIN
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_app',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'MFA verifier must remain inaccessible to application and finance login roles';
      END IF;
      IF has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_signing_keys', 'SELECT')
         OR has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_assertion_uses', 'SELECT') THEN
        RAISE EXCEPTION 'Finance API role must not read MFA key or replay tables';
      END IF;
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_payment_submissions_unchecked_v1(uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'Finance API role retains access to unchecked finance functions';
      END IF;
    END;
    $finance_mfa_acl$;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 053 is forward-only: reverting would re-expose direct SQL finance entry points without database-verifiable MFA.'
  );
};

           OR COALESCE(claims->>'iat', '') !~ '^[0-9]{1,12}
          RAISE EXCEPTION 'Invalid claims';
        END IF;
        assertion_id := (claims->>'jti')::uuid;
        auth_time := (claims->>'auth_time')::bigint;
        issued_at := (claims->>'iat')::bigint;
        expires_at := (claims->>'exp')::bigint;
        session_hash := decode(claims->>'session_binding', 'hex');
        supplied_signature := decode(translate(p_signature, '-_', '+/') || '=', 'base64');
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END;

      IF claims->>'v' IS DISTINCT FROM '1'
         OR claims->>'iss' IS DISTINCT FROM 'infinyx-platform-finance-api'
         OR claims->>'aud' IS DISTINCT FROM 'infinyx-platform-finance-db'
         OR claims->>'user_id' IS DISTINCT FROM p_actor_user_id::text
         OR claims->>'permission' IS DISTINCT FROM p_permission
         OR claims->>'operation' IS DISTINCT FROM p_operation
         OR claims->>'resource_id' IS DISTINCT FROM p_resource_id::text
         OR claims->>'xid' IS DISTINCT FROM pg_current_xact_id()::text
         OR claims->>'pid' IS DISTINCT FROM pg_backend_pid()::text
         OR COALESCE(claims->>'session_binding', '') !~ '^[a-f0-9]{64}
         OR octet_length(session_hash) <> 32
         OR COALESCE(claims->>'oidc_issuer', '') = ''
         OR COALESCE(claims->>'oidc_subject', '') = ''
         OR COALESCE(claims->>'acr', '') = ''
         OR jsonb_array_length(claims->'api_audience') NOT BETWEEN 1 AND 8
         OR jsonb_array_length(claims->'amr') NOT BETWEEN 1 AND 16
         OR lower(NULLIF(current_setting('app.user_id', true), '')) IS DISTINCT FROM lower(p_actor_user_id::text) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT key.secret_key
        INTO signing_key
        FROM public.platform_finance_mfa_signing_keys AS signing_key_row
       WHERE signing_key_row.key_id = claims->>'kid'
         AND signing_key_row.revoked_at IS NULL
         AND signing_key_row.not_before <= clock_timestamp()
         AND (signing_key_row.not_after IS NULL OR signing_key_row.not_after > clock_timestamp());
      IF signing_key IS NULL THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      expected_signature := public.hmac(convert_to(p_payload, 'UTF8'), signing_key, 'sha256');
      IF NOT public.platform_finance_mfa_signature_matches(expected_signature, supplied_signature) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      current_epoch := floor(extract(epoch FROM clock_timestamp()))::bigint;
      IF auth_time < 1 OR auth_time > current_epoch
         OR current_epoch - auth_time > 900
         OR issued_at > current_epoch + 5
         OR issued_at < auth_time
         OR expires_at <= current_epoch
         OR expires_at <= issued_at
         OR expires_at - issued_at > 30
         OR expires_at > auth_time + 900 THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT EXISTS (
        SELECT 1
          FROM public.web_sessions AS session
          JOIN public.user_account_security AS account
            ON account.user_id = session.user_id
          JOIN LATERAL public.lock_active_external_identity_lifecycle(
            session.user_id, session.issuer, session.subject
          ) AS lifecycle
            ON lifecycle.version = session.identity_lifecycle_version
           AND lifecycle.session_security_generation = session.user_session_security_generation
         WHERE session.session_id_hash = session_hash
           AND session.user_id = p_actor_user_id
           AND session.issuer = claims->>'oidc_issuer'
           AND session.subject = claims->>'oidc_subject'
           AND session.revoked_at IS NULL
           AND session.idle_expires_at > clock_timestamp()
           AND session.absolute_expires_at > clock_timestamp()
           AND account.status = 'active'
      ) INTO active_session;
      IF NOT active_session THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.platform_finance_mfa_assertion_uses (
        jti, actor_user_id, permission_key, operation, resource_id,
        transaction_id, backend_pid, expires_at
      ) VALUES (
        assertion_id, p_actor_user_id, p_permission, p_operation, p_resource_id,
        pg_current_xact_id(), pg_backend_pid(), to_timestamp(expires_at)
      )
      ON CONFLICT (jti) DO NOTHING;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;
    END;
    $function$;
    ALTER FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    -- Retain the original SECURITY DEFINER bodies as executor-only inner
    -- functions. The public finance entry points below become assertion gates.
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid)
      RENAME TO platform_verify_payment_unchecked_v1;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text)
      RENAME TO platform_reject_payment_unchecked_v1;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid)
      RENAME TO platform_list_payment_submissions_unchecked_v1;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid)
      RENAME TO platform_get_payment_submission_unchecked_v1;
    ALTER FUNCTION public.platform_list_settlements(uuid)
      RENAME TO platform_list_settlements_unchecked_v1;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      RENAME TO platform_list_seller_payment_instructions_unchecked_v1;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text)
      RENAME TO platform_review_seller_payment_instruction_unchecked_v1;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      RENAME TO platform_list_buyer_payment_receipts_unchecked_v1;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid)
      RENAME TO platform_get_buyer_receipt_content_ref_unchecked_v1;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)
      RENAME TO platform_review_buyer_payment_receipt_unchecked_v1;

    REVOKE ALL ON FUNCTION public.platform_verify_payment_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_reject_payment_unchecked_v1(uuid, uuid, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_settlements_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction_unchecked_v1(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt_unchecked_v1(uuid, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_verify_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.verify', 'platform_verify_payment', p_payment_submission_id
      );
      RETURN public.platform_verify_payment_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_reject_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid, p_rejection_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.reject', 'platform_reject_payment', p_payment_submission_id
      );
      RETURN public.platform_reject_payment_unchecked_v1(
        p_actor_user_id, p_payment_submission_id, p_rejection_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_payment_submissions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_list_payment_submissions', NULL
      );
      RETURN public.platform_list_payment_submissions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_payment_submission(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_get_payment_submission', p_payment_submission_id
      );
      RETURN public.platform_get_payment_submission_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_settlements(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.settlement.read', 'platform_list_settlements', NULL
      );
      RETURN public.platform_list_settlements_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_settlements(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_settlements(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_seller_payment_instructions', NULL
      );
      RETURN public.platform_list_seller_payment_instructions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid, p_decision text, p_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_seller_payment_instruction.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_seller_payment_instruction.reject';
      ELSE
        RAISE EXCEPTION 'Invalid payment instruction decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_payment_instruction_id
      );
      RETURN public.platform_review_seller_payment_instruction_unchecked_v1(
        p_actor_user_id, p_payment_instruction_id, p_decision, p_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_buyer_payment_receipts(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_buyer_payment_receipts', NULL
      );
      RETURN public.platform_list_buyer_payment_receipts_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_buyer_receipt_content_ref(
      p_actor_user_id uuid, p_receipt_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_get_buyer_receipt_content_ref', p_receipt_id
      );
      RETURN public.platform_get_buyer_receipt_content_ref_unchecked_v1(p_actor_user_id, p_receipt_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_buyer_payment_receipt(
      p_actor_user_id uuid, p_receipt_id uuid, p_decision text, p_reason text,
      p_correlation_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_buyer_payment_receipt.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_buyer_payment_receipt.reject';
      ELSE
        RAISE EXCEPTION 'Invalid buyer receipt decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_receipt_id
      );
      RETURN public.platform_review_buyer_payment_receipt_unchecked_v1(
        p_actor_user_id, p_receipt_id, p_decision, p_reason, p_correlation_id
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      TO infinyx_platform_finance_api;

    DO $finance_mfa_acl$
    BEGIN
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_app',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'MFA verifier must remain inaccessible to application and finance login roles';
      END IF;
      IF has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_signing_keys', 'SELECT')
         OR has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_assertion_uses', 'SELECT') THEN
        RAISE EXCEPTION 'Finance API role must not read MFA key or replay tables';
      END IF;
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_payment_submissions_unchecked_v1(uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'Finance API role retains access to unchecked finance functions';
      END IF;
    END;
    $finance_mfa_acl$;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 053 is forward-only: reverting would re-expose direct SQL finance entry points without database-verifiable MFA.'
  );
};

         OR octet_length(session_hash) <> 32
         OR COALESCE(claims->>'oidc_issuer', '') = ''
         OR COALESCE(claims->>'oidc_subject', '') = ''
         OR COALESCE(claims->>'acr', '') = ''
         OR jsonb_array_length(claims->'api_audience') NOT BETWEEN 1 AND 8
         OR jsonb_array_length(claims->'amr') NOT BETWEEN 1 AND 16
         OR lower(NULLIF(current_setting('app.user_id', true), '')) IS DISTINCT FROM lower(p_actor_user_id::text) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT key.secret_key
        INTO signing_key
        FROM public.platform_finance_mfa_signing_keys AS signing_key_row
       WHERE signing_key_row.key_id = claims->>'kid'
         AND signing_key_row.revoked_at IS NULL
         AND signing_key_row.not_before <= clock_timestamp()
         AND (signing_key_row.not_after IS NULL OR signing_key_row.not_after > clock_timestamp());
      IF signing_key IS NULL THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      expected_signature := public.hmac(convert_to(p_payload, 'UTF8'), signing_key, 'sha256');
      IF NOT public.platform_finance_mfa_signature_matches(expected_signature, supplied_signature) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      current_epoch := floor(extract(epoch FROM clock_timestamp()))::bigint;
      IF auth_time < 1 OR auth_time > current_epoch
         OR current_epoch - auth_time > 900
         OR issued_at > current_epoch + 5
         OR issued_at < auth_time
         OR expires_at <= current_epoch
         OR expires_at <= issued_at
         OR expires_at - issued_at > 30
         OR expires_at > auth_time + 900 THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT EXISTS (
        SELECT 1
          FROM public.web_sessions AS session
          JOIN public.user_account_security AS account
            ON account.user_id = session.user_id
          JOIN LATERAL public.lock_active_external_identity_lifecycle(
            session.user_id, session.issuer, session.subject
          ) AS lifecycle
            ON lifecycle.version = session.identity_lifecycle_version
           AND lifecycle.session_security_generation = session.user_session_security_generation
         WHERE session.session_id_hash = session_hash
           AND session.user_id = p_actor_user_id
           AND session.issuer = claims->>'oidc_issuer'
           AND session.subject = claims->>'oidc_subject'
           AND session.revoked_at IS NULL
           AND session.idle_expires_at > clock_timestamp()
           AND session.absolute_expires_at > clock_timestamp()
           AND account.status = 'active'
      ) INTO active_session;
      IF NOT active_session THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.platform_finance_mfa_assertion_uses (
        jti, actor_user_id, permission_key, operation, resource_id,
        transaction_id, backend_pid, expires_at
      ) VALUES (
        assertion_id, p_actor_user_id, p_permission, p_operation, p_resource_id,
        pg_current_xact_id(), pg_backend_pid(), to_timestamp(expires_at)
      )
      ON CONFLICT (jti) DO NOTHING;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;
    END;
    $function$;
    ALTER FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    -- Retain the original SECURITY DEFINER bodies as executor-only inner
    -- functions. The public finance entry points below become assertion gates.
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid)
      RENAME TO platform_verify_payment_unchecked_v1;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text)
      RENAME TO platform_reject_payment_unchecked_v1;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid)
      RENAME TO platform_list_payment_submissions_unchecked_v1;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid)
      RENAME TO platform_get_payment_submission_unchecked_v1;
    ALTER FUNCTION public.platform_list_settlements(uuid)
      RENAME TO platform_list_settlements_unchecked_v1;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      RENAME TO platform_list_seller_payment_instructions_unchecked_v1;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text)
      RENAME TO platform_review_seller_payment_instruction_unchecked_v1;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      RENAME TO platform_list_buyer_payment_receipts_unchecked_v1;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid)
      RENAME TO platform_get_buyer_receipt_content_ref_unchecked_v1;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)
      RENAME TO platform_review_buyer_payment_receipt_unchecked_v1;

    REVOKE ALL ON FUNCTION public.platform_verify_payment_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_reject_payment_unchecked_v1(uuid, uuid, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_settlements_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction_unchecked_v1(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt_unchecked_v1(uuid, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_verify_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.verify', 'platform_verify_payment', p_payment_submission_id
      );
      RETURN public.platform_verify_payment_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_reject_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid, p_rejection_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.reject', 'platform_reject_payment', p_payment_submission_id
      );
      RETURN public.platform_reject_payment_unchecked_v1(
        p_actor_user_id, p_payment_submission_id, p_rejection_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_payment_submissions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_list_payment_submissions', NULL
      );
      RETURN public.platform_list_payment_submissions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_payment_submission(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_get_payment_submission', p_payment_submission_id
      );
      RETURN public.platform_get_payment_submission_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_settlements(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.settlement.read', 'platform_list_settlements', NULL
      );
      RETURN public.platform_list_settlements_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_settlements(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_settlements(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_seller_payment_instructions', NULL
      );
      RETURN public.platform_list_seller_payment_instructions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid, p_decision text, p_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_seller_payment_instruction.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_seller_payment_instruction.reject';
      ELSE
        RAISE EXCEPTION 'Invalid payment instruction decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_payment_instruction_id
      );
      RETURN public.platform_review_seller_payment_instruction_unchecked_v1(
        p_actor_user_id, p_payment_instruction_id, p_decision, p_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_buyer_payment_receipts(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_buyer_payment_receipts', NULL
      );
      RETURN public.platform_list_buyer_payment_receipts_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_buyer_receipt_content_ref(
      p_actor_user_id uuid, p_receipt_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_get_buyer_receipt_content_ref', p_receipt_id
      );
      RETURN public.platform_get_buyer_receipt_content_ref_unchecked_v1(p_actor_user_id, p_receipt_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_buyer_payment_receipt(
      p_actor_user_id uuid, p_receipt_id uuid, p_decision text, p_reason text,
      p_correlation_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_buyer_payment_receipt.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_buyer_payment_receipt.reject';
      ELSE
        RAISE EXCEPTION 'Invalid buyer receipt decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_receipt_id
      );
      RETURN public.platform_review_buyer_payment_receipt_unchecked_v1(
        p_actor_user_id, p_receipt_id, p_decision, p_reason, p_correlation_id
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      TO infinyx_platform_finance_api;

    DO $finance_mfa_acl$
    BEGIN
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_app',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'MFA verifier must remain inaccessible to application and finance login roles';
      END IF;
      IF has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_signing_keys', 'SELECT')
         OR has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_assertion_uses', 'SELECT') THEN
        RAISE EXCEPTION 'Finance API role must not read MFA key or replay tables';
      END IF;
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_payment_submissions_unchecked_v1(uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'Finance API role retains access to unchecked finance functions';
      END IF;
    END;
    $finance_mfa_acl$;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 053 is forward-only: reverting would re-expose direct SQL finance entry points without database-verifiable MFA.'
  );
};

           OR COALESCE(claims->>'exp', '') !~ '^[0-9]{1,12}
          RAISE EXCEPTION 'Invalid claims';
        END IF;
        assertion_id := (claims->>'jti')::uuid;
        auth_time := (claims->>'auth_time')::bigint;
        issued_at := (claims->>'iat')::bigint;
        expires_at := (claims->>'exp')::bigint;
        session_hash := decode(claims->>'session_binding', 'hex');
        supplied_signature := decode(translate(p_signature, '-_', '+/') || '=', 'base64');
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END;

      IF claims->>'v' IS DISTINCT FROM '1'
         OR claims->>'iss' IS DISTINCT FROM 'infinyx-platform-finance-api'
         OR claims->>'aud' IS DISTINCT FROM 'infinyx-platform-finance-db'
         OR claims->>'user_id' IS DISTINCT FROM p_actor_user_id::text
         OR claims->>'permission' IS DISTINCT FROM p_permission
         OR claims->>'operation' IS DISTINCT FROM p_operation
         OR claims->>'resource_id' IS DISTINCT FROM p_resource_id::text
         OR claims->>'xid' IS DISTINCT FROM pg_current_xact_id()::text
         OR claims->>'pid' IS DISTINCT FROM pg_backend_pid()::text
         OR COALESCE(claims->>'session_binding', '') !~ '^[a-f0-9]{64}
         OR octet_length(session_hash) <> 32
         OR COALESCE(claims->>'oidc_issuer', '') = ''
         OR COALESCE(claims->>'oidc_subject', '') = ''
         OR COALESCE(claims->>'acr', '') = ''
         OR jsonb_array_length(claims->'api_audience') NOT BETWEEN 1 AND 8
         OR jsonb_array_length(claims->'amr') NOT BETWEEN 1 AND 16
         OR lower(NULLIF(current_setting('app.user_id', true), '')) IS DISTINCT FROM lower(p_actor_user_id::text) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT key.secret_key
        INTO signing_key
        FROM public.platform_finance_mfa_signing_keys AS signing_key_row
       WHERE signing_key_row.key_id = claims->>'kid'
         AND signing_key_row.revoked_at IS NULL
         AND signing_key_row.not_before <= clock_timestamp()
         AND (signing_key_row.not_after IS NULL OR signing_key_row.not_after > clock_timestamp());
      IF signing_key IS NULL THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      expected_signature := public.hmac(convert_to(p_payload, 'UTF8'), signing_key, 'sha256');
      IF NOT public.platform_finance_mfa_signature_matches(expected_signature, supplied_signature) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      current_epoch := floor(extract(epoch FROM clock_timestamp()))::bigint;
      IF auth_time < 1 OR auth_time > current_epoch
         OR current_epoch - auth_time > 900
         OR issued_at > current_epoch + 5
         OR issued_at < auth_time
         OR expires_at <= current_epoch
         OR expires_at <= issued_at
         OR expires_at - issued_at > 30
         OR expires_at > auth_time + 900 THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT EXISTS (
        SELECT 1
          FROM public.web_sessions AS session
          JOIN public.user_account_security AS account
            ON account.user_id = session.user_id
          JOIN LATERAL public.lock_active_external_identity_lifecycle(
            session.user_id, session.issuer, session.subject
          ) AS lifecycle
            ON lifecycle.version = session.identity_lifecycle_version
           AND lifecycle.session_security_generation = session.user_session_security_generation
         WHERE session.session_id_hash = session_hash
           AND session.user_id = p_actor_user_id
           AND session.issuer = claims->>'oidc_issuer'
           AND session.subject = claims->>'oidc_subject'
           AND session.revoked_at IS NULL
           AND session.idle_expires_at > clock_timestamp()
           AND session.absolute_expires_at > clock_timestamp()
           AND account.status = 'active'
      ) INTO active_session;
      IF NOT active_session THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.platform_finance_mfa_assertion_uses (
        jti, actor_user_id, permission_key, operation, resource_id,
        transaction_id, backend_pid, expires_at
      ) VALUES (
        assertion_id, p_actor_user_id, p_permission, p_operation, p_resource_id,
        pg_current_xact_id(), pg_backend_pid(), to_timestamp(expires_at)
      )
      ON CONFLICT (jti) DO NOTHING;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;
    END;
    $function$;
    ALTER FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    -- Retain the original SECURITY DEFINER bodies as executor-only inner
    -- functions. The public finance entry points below become assertion gates.
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid)
      RENAME TO platform_verify_payment_unchecked_v1;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text)
      RENAME TO platform_reject_payment_unchecked_v1;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid)
      RENAME TO platform_list_payment_submissions_unchecked_v1;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid)
      RENAME TO platform_get_payment_submission_unchecked_v1;
    ALTER FUNCTION public.platform_list_settlements(uuid)
      RENAME TO platform_list_settlements_unchecked_v1;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      RENAME TO platform_list_seller_payment_instructions_unchecked_v1;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text)
      RENAME TO platform_review_seller_payment_instruction_unchecked_v1;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      RENAME TO platform_list_buyer_payment_receipts_unchecked_v1;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid)
      RENAME TO platform_get_buyer_receipt_content_ref_unchecked_v1;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)
      RENAME TO platform_review_buyer_payment_receipt_unchecked_v1;

    REVOKE ALL ON FUNCTION public.platform_verify_payment_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_reject_payment_unchecked_v1(uuid, uuid, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_settlements_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction_unchecked_v1(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt_unchecked_v1(uuid, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_verify_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.verify', 'platform_verify_payment', p_payment_submission_id
      );
      RETURN public.platform_verify_payment_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_reject_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid, p_rejection_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.reject', 'platform_reject_payment', p_payment_submission_id
      );
      RETURN public.platform_reject_payment_unchecked_v1(
        p_actor_user_id, p_payment_submission_id, p_rejection_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_payment_submissions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_list_payment_submissions', NULL
      );
      RETURN public.platform_list_payment_submissions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_payment_submission(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_get_payment_submission', p_payment_submission_id
      );
      RETURN public.platform_get_payment_submission_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_settlements(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.settlement.read', 'platform_list_settlements', NULL
      );
      RETURN public.platform_list_settlements_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_settlements(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_settlements(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_seller_payment_instructions', NULL
      );
      RETURN public.platform_list_seller_payment_instructions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid, p_decision text, p_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_seller_payment_instruction.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_seller_payment_instruction.reject';
      ELSE
        RAISE EXCEPTION 'Invalid payment instruction decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_payment_instruction_id
      );
      RETURN public.platform_review_seller_payment_instruction_unchecked_v1(
        p_actor_user_id, p_payment_instruction_id, p_decision, p_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_buyer_payment_receipts(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_buyer_payment_receipts', NULL
      );
      RETURN public.platform_list_buyer_payment_receipts_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_buyer_receipt_content_ref(
      p_actor_user_id uuid, p_receipt_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_get_buyer_receipt_content_ref', p_receipt_id
      );
      RETURN public.platform_get_buyer_receipt_content_ref_unchecked_v1(p_actor_user_id, p_receipt_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_buyer_payment_receipt(
      p_actor_user_id uuid, p_receipt_id uuid, p_decision text, p_reason text,
      p_correlation_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_buyer_payment_receipt.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_buyer_payment_receipt.reject';
      ELSE
        RAISE EXCEPTION 'Invalid buyer receipt decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_receipt_id
      );
      RETURN public.platform_review_buyer_payment_receipt_unchecked_v1(
        p_actor_user_id, p_receipt_id, p_decision, p_reason, p_correlation_id
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      TO infinyx_platform_finance_api;

    DO $finance_mfa_acl$
    BEGIN
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_app',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'MFA verifier must remain inaccessible to application and finance login roles';
      END IF;
      IF has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_signing_keys', 'SELECT')
         OR has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_assertion_uses', 'SELECT') THEN
        RAISE EXCEPTION 'Finance API role must not read MFA key or replay tables';
      END IF;
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_payment_submissions_unchecked_v1(uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'Finance API role retains access to unchecked finance functions';
      END IF;
    END;
    $finance_mfa_acl$;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 053 is forward-only: reverting would re-expose direct SQL finance entry points without database-verifiable MFA.'
  );
};

         OR octet_length(session_hash) <> 32
         OR COALESCE(claims->>'oidc_issuer', '') = ''
         OR COALESCE(claims->>'oidc_subject', '') = ''
         OR COALESCE(claims->>'acr', '') = ''
         OR jsonb_array_length(claims->'api_audience') NOT BETWEEN 1 AND 8
         OR jsonb_array_length(claims->'amr') NOT BETWEEN 1 AND 16
         OR lower(NULLIF(current_setting('app.user_id', true), '')) IS DISTINCT FROM lower(p_actor_user_id::text) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT key.secret_key
        INTO signing_key
        FROM public.platform_finance_mfa_signing_keys AS signing_key_row
       WHERE signing_key_row.key_id = claims->>'kid'
         AND signing_key_row.revoked_at IS NULL
         AND signing_key_row.not_before <= clock_timestamp()
         AND (signing_key_row.not_after IS NULL OR signing_key_row.not_after > clock_timestamp());
      IF signing_key IS NULL THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      expected_signature := public.hmac(convert_to(p_payload, 'UTF8'), signing_key, 'sha256');
      IF NOT public.platform_finance_mfa_signature_matches(expected_signature, supplied_signature) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      current_epoch := floor(extract(epoch FROM clock_timestamp()))::bigint;
      IF auth_time < 1 OR auth_time > current_epoch
         OR current_epoch - auth_time > 900
         OR issued_at > current_epoch + 5
         OR issued_at < auth_time
         OR expires_at <= current_epoch
         OR expires_at <= issued_at
         OR expires_at - issued_at > 30
         OR expires_at > auth_time + 900 THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT EXISTS (
        SELECT 1
          FROM public.web_sessions AS session
          JOIN public.user_account_security AS account
            ON account.user_id = session.user_id
          JOIN LATERAL public.lock_active_external_identity_lifecycle(
            session.user_id, session.issuer, session.subject
          ) AS lifecycle
            ON lifecycle.version = session.identity_lifecycle_version
           AND lifecycle.session_security_generation = session.user_session_security_generation
         WHERE session.session_id_hash = session_hash
           AND session.user_id = p_actor_user_id
           AND session.issuer = claims->>'oidc_issuer'
           AND session.subject = claims->>'oidc_subject'
           AND session.revoked_at IS NULL
           AND session.idle_expires_at > clock_timestamp()
           AND session.absolute_expires_at > clock_timestamp()
           AND account.status = 'active'
      ) INTO active_session;
      IF NOT active_session THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.platform_finance_mfa_assertion_uses (
        jti, actor_user_id, permission_key, operation, resource_id,
        transaction_id, backend_pid, expires_at
      ) VALUES (
        assertion_id, p_actor_user_id, p_permission, p_operation, p_resource_id,
        pg_current_xact_id(), pg_backend_pid(), to_timestamp(expires_at)
      )
      ON CONFLICT (jti) DO NOTHING;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;
    END;
    $function$;
    ALTER FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    -- Retain the original SECURITY DEFINER bodies as executor-only inner
    -- functions. The public finance entry points below become assertion gates.
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid)
      RENAME TO platform_verify_payment_unchecked_v1;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text)
      RENAME TO platform_reject_payment_unchecked_v1;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid)
      RENAME TO platform_list_payment_submissions_unchecked_v1;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid)
      RENAME TO platform_get_payment_submission_unchecked_v1;
    ALTER FUNCTION public.platform_list_settlements(uuid)
      RENAME TO platform_list_settlements_unchecked_v1;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      RENAME TO platform_list_seller_payment_instructions_unchecked_v1;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text)
      RENAME TO platform_review_seller_payment_instruction_unchecked_v1;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      RENAME TO platform_list_buyer_payment_receipts_unchecked_v1;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid)
      RENAME TO platform_get_buyer_receipt_content_ref_unchecked_v1;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)
      RENAME TO platform_review_buyer_payment_receipt_unchecked_v1;

    REVOKE ALL ON FUNCTION public.platform_verify_payment_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_reject_payment_unchecked_v1(uuid, uuid, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_settlements_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction_unchecked_v1(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt_unchecked_v1(uuid, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_verify_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.verify', 'platform_verify_payment', p_payment_submission_id
      );
      RETURN public.platform_verify_payment_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_reject_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid, p_rejection_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.reject', 'platform_reject_payment', p_payment_submission_id
      );
      RETURN public.platform_reject_payment_unchecked_v1(
        p_actor_user_id, p_payment_submission_id, p_rejection_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_payment_submissions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_list_payment_submissions', NULL
      );
      RETURN public.platform_list_payment_submissions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_payment_submission(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_get_payment_submission', p_payment_submission_id
      );
      RETURN public.platform_get_payment_submission_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_settlements(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.settlement.read', 'platform_list_settlements', NULL
      );
      RETURN public.platform_list_settlements_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_settlements(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_settlements(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_seller_payment_instructions', NULL
      );
      RETURN public.platform_list_seller_payment_instructions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid, p_decision text, p_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_seller_payment_instruction.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_seller_payment_instruction.reject';
      ELSE
        RAISE EXCEPTION 'Invalid payment instruction decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_payment_instruction_id
      );
      RETURN public.platform_review_seller_payment_instruction_unchecked_v1(
        p_actor_user_id, p_payment_instruction_id, p_decision, p_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_buyer_payment_receipts(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_buyer_payment_receipts', NULL
      );
      RETURN public.platform_list_buyer_payment_receipts_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_buyer_receipt_content_ref(
      p_actor_user_id uuid, p_receipt_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_get_buyer_receipt_content_ref', p_receipt_id
      );
      RETURN public.platform_get_buyer_receipt_content_ref_unchecked_v1(p_actor_user_id, p_receipt_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_buyer_payment_receipt(
      p_actor_user_id uuid, p_receipt_id uuid, p_decision text, p_reason text,
      p_correlation_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_buyer_payment_receipt.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_buyer_payment_receipt.reject';
      ELSE
        RAISE EXCEPTION 'Invalid buyer receipt decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_receipt_id
      );
      RETURN public.platform_review_buyer_payment_receipt_unchecked_v1(
        p_actor_user_id, p_receipt_id, p_decision, p_reason, p_correlation_id
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      TO infinyx_platform_finance_api;

    DO $finance_mfa_acl$
    BEGIN
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_app',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'MFA verifier must remain inaccessible to application and finance login roles';
      END IF;
      IF has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_signing_keys', 'SELECT')
         OR has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_assertion_uses', 'SELECT') THEN
        RAISE EXCEPTION 'Finance API role must not read MFA key or replay tables';
      END IF;
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_payment_submissions_unchecked_v1(uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'Finance API role retains access to unchecked finance functions';
      END IF;
    END;
    $finance_mfa_acl$;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 053 is forward-only: reverting would re-expose direct SQL finance entry points without database-verifiable MFA.'
  );
};

           OR jsonb_typeof(claims->'jti') IS DISTINCT FROM 'string'
           OR jsonb_typeof(claims->'kid') IS DISTINCT FROM 'string'
           OR jsonb_typeof(claims->'session_binding') IS DISTINCT FROM 'string'
           OR jsonb_typeof(claims->'oidc_issuer') IS DISTINCT FROM 'string'
           OR jsonb_typeof(claims->'oidc_subject') IS DISTINCT FROM 'string'
           OR jsonb_typeof(claims->'acr') IS DISTINCT FROM 'string' THEN
          RAISE EXCEPTION 'Invalid claims';
        END IF;
        assertion_id := (claims->>'jti')::uuid;
        auth_time := (claims->>'auth_time')::bigint;
        issued_at := (claims->>'iat')::bigint;
        expires_at := (claims->>'exp')::bigint;
        session_hash := decode(claims->>'session_binding', 'hex');
        supplied_signature := decode(translate(p_signature, '-_', '+/') || '=', 'base64');
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END;

      IF claims->>'v' IS DISTINCT FROM '1'
         OR claims->>'iss' IS DISTINCT FROM 'infinyx-platform-finance-api'
         OR claims->>'aud' IS DISTINCT FROM 'infinyx-platform-finance-db'
         OR claims->>'user_id' IS DISTINCT FROM p_actor_user_id::text
         OR claims->>'permission' IS DISTINCT FROM p_permission
         OR claims->>'operation' IS DISTINCT FROM p_operation
         OR claims->>'resource_id' IS DISTINCT FROM p_resource_id::text
         OR claims->>'xid' IS DISTINCT FROM pg_current_xact_id()::text
         OR claims->>'pid' IS DISTINCT FROM pg_backend_pid()::text
         OR COALESCE(claims->>'session_binding', '') !~ '^[a-f0-9]{64}
         OR octet_length(session_hash) <> 32
         OR COALESCE(claims->>'oidc_issuer', '') = ''
         OR COALESCE(claims->>'oidc_subject', '') = ''
         OR COALESCE(claims->>'acr', '') = ''
         OR jsonb_array_length(claims->'api_audience') NOT BETWEEN 1 AND 8
         OR jsonb_array_length(claims->'amr') NOT BETWEEN 1 AND 16
         OR lower(NULLIF(current_setting('app.user_id', true), '')) IS DISTINCT FROM lower(p_actor_user_id::text) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT key.secret_key
        INTO signing_key
        FROM public.platform_finance_mfa_signing_keys AS signing_key_row
       WHERE signing_key_row.key_id = claims->>'kid'
         AND signing_key_row.revoked_at IS NULL
         AND signing_key_row.not_before <= clock_timestamp()
         AND (signing_key_row.not_after IS NULL OR signing_key_row.not_after > clock_timestamp());
      IF signing_key IS NULL THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      expected_signature := public.hmac(convert_to(p_payload, 'UTF8'), signing_key, 'sha256');
      IF NOT public.platform_finance_mfa_signature_matches(expected_signature, supplied_signature) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      current_epoch := floor(extract(epoch FROM clock_timestamp()))::bigint;
      IF auth_time < 1 OR auth_time > current_epoch
         OR current_epoch - auth_time > 900
         OR issued_at > current_epoch + 5
         OR issued_at < auth_time
         OR expires_at <= current_epoch
         OR expires_at <= issued_at
         OR expires_at - issued_at > 30
         OR expires_at > auth_time + 900 THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT EXISTS (
        SELECT 1
          FROM public.web_sessions AS session
          JOIN public.user_account_security AS account
            ON account.user_id = session.user_id
          JOIN LATERAL public.lock_active_external_identity_lifecycle(
            session.user_id, session.issuer, session.subject
          ) AS lifecycle
            ON lifecycle.version = session.identity_lifecycle_version
           AND lifecycle.session_security_generation = session.user_session_security_generation
         WHERE session.session_id_hash = session_hash
           AND session.user_id = p_actor_user_id
           AND session.issuer = claims->>'oidc_issuer'
           AND session.subject = claims->>'oidc_subject'
           AND session.revoked_at IS NULL
           AND session.idle_expires_at > clock_timestamp()
           AND session.absolute_expires_at > clock_timestamp()
           AND account.status = 'active'
      ) INTO active_session;
      IF NOT active_session THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.platform_finance_mfa_assertion_uses (
        jti, actor_user_id, permission_key, operation, resource_id,
        transaction_id, backend_pid, expires_at
      ) VALUES (
        assertion_id, p_actor_user_id, p_permission, p_operation, p_resource_id,
        pg_current_xact_id(), pg_backend_pid(), to_timestamp(expires_at)
      )
      ON CONFLICT (jti) DO NOTHING;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;
    END;
    $function$;
    ALTER FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    -- Retain the original SECURITY DEFINER bodies as executor-only inner
    -- functions. The public finance entry points below become assertion gates.
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid)
      RENAME TO platform_verify_payment_unchecked_v1;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text)
      RENAME TO platform_reject_payment_unchecked_v1;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid)
      RENAME TO platform_list_payment_submissions_unchecked_v1;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid)
      RENAME TO platform_get_payment_submission_unchecked_v1;
    ALTER FUNCTION public.platform_list_settlements(uuid)
      RENAME TO platform_list_settlements_unchecked_v1;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      RENAME TO platform_list_seller_payment_instructions_unchecked_v1;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text)
      RENAME TO platform_review_seller_payment_instruction_unchecked_v1;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      RENAME TO platform_list_buyer_payment_receipts_unchecked_v1;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid)
      RENAME TO platform_get_buyer_receipt_content_ref_unchecked_v1;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)
      RENAME TO platform_review_buyer_payment_receipt_unchecked_v1;

    REVOKE ALL ON FUNCTION public.platform_verify_payment_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_reject_payment_unchecked_v1(uuid, uuid, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_settlements_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction_unchecked_v1(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt_unchecked_v1(uuid, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_verify_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.verify', 'platform_verify_payment', p_payment_submission_id
      );
      RETURN public.platform_verify_payment_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_reject_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid, p_rejection_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.reject', 'platform_reject_payment', p_payment_submission_id
      );
      RETURN public.platform_reject_payment_unchecked_v1(
        p_actor_user_id, p_payment_submission_id, p_rejection_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_payment_submissions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_list_payment_submissions', NULL
      );
      RETURN public.platform_list_payment_submissions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_payment_submission(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_get_payment_submission', p_payment_submission_id
      );
      RETURN public.platform_get_payment_submission_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_settlements(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.settlement.read', 'platform_list_settlements', NULL
      );
      RETURN public.platform_list_settlements_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_settlements(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_settlements(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_seller_payment_instructions', NULL
      );
      RETURN public.platform_list_seller_payment_instructions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid, p_decision text, p_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_seller_payment_instruction.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_seller_payment_instruction.reject';
      ELSE
        RAISE EXCEPTION 'Invalid payment instruction decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_payment_instruction_id
      );
      RETURN public.platform_review_seller_payment_instruction_unchecked_v1(
        p_actor_user_id, p_payment_instruction_id, p_decision, p_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_buyer_payment_receipts(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_buyer_payment_receipts', NULL
      );
      RETURN public.platform_list_buyer_payment_receipts_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_buyer_receipt_content_ref(
      p_actor_user_id uuid, p_receipt_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_get_buyer_receipt_content_ref', p_receipt_id
      );
      RETURN public.platform_get_buyer_receipt_content_ref_unchecked_v1(p_actor_user_id, p_receipt_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_buyer_payment_receipt(
      p_actor_user_id uuid, p_receipt_id uuid, p_decision text, p_reason text,
      p_correlation_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_buyer_payment_receipt.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_buyer_payment_receipt.reject';
      ELSE
        RAISE EXCEPTION 'Invalid buyer receipt decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_receipt_id
      );
      RETURN public.platform_review_buyer_payment_receipt_unchecked_v1(
        p_actor_user_id, p_receipt_id, p_decision, p_reason, p_correlation_id
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      TO infinyx_platform_finance_api;

    DO $finance_mfa_acl$
    BEGIN
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_app',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'MFA verifier must remain inaccessible to application and finance login roles';
      END IF;
      IF has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_signing_keys', 'SELECT')
         OR has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_assertion_uses', 'SELECT') THEN
        RAISE EXCEPTION 'Finance API role must not read MFA key or replay tables';
      END IF;
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_payment_submissions_unchecked_v1(uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'Finance API role retains access to unchecked finance functions';
      END IF;
    END;
    $finance_mfa_acl$;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 053 is forward-only: reverting would re-expose direct SQL finance entry points without database-verifiable MFA.'
  );
};

         OR octet_length(session_hash) <> 32
         OR COALESCE(claims->>'oidc_issuer', '') = ''
         OR COALESCE(claims->>'oidc_subject', '') = ''
         OR COALESCE(claims->>'acr', '') = ''
         OR jsonb_array_length(claims->'api_audience') NOT BETWEEN 1 AND 8
         OR jsonb_array_length(claims->'amr') NOT BETWEEN 1 AND 16
         OR lower(NULLIF(current_setting('app.user_id', true), '')) IS DISTINCT FROM lower(p_actor_user_id::text) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT key.secret_key
        INTO signing_key
        FROM public.platform_finance_mfa_signing_keys AS signing_key_row
       WHERE signing_key_row.key_id = claims->>'kid'
         AND signing_key_row.revoked_at IS NULL
         AND signing_key_row.not_before <= clock_timestamp()
         AND (signing_key_row.not_after IS NULL OR signing_key_row.not_after > clock_timestamp());
      IF signing_key IS NULL THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      expected_signature := public.hmac(convert_to(p_payload, 'UTF8'), signing_key, 'sha256');
      IF NOT public.platform_finance_mfa_signature_matches(expected_signature, supplied_signature) THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      current_epoch := floor(extract(epoch FROM clock_timestamp()))::bigint;
      IF auth_time < 1 OR auth_time > current_epoch
         OR current_epoch - auth_time > 900
         OR issued_at > current_epoch + 5
         OR issued_at < auth_time
         OR expires_at <= current_epoch
         OR expires_at <= issued_at
         OR expires_at - issued_at > 30
         OR expires_at > auth_time + 900 THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      SELECT EXISTS (
        SELECT 1
          FROM public.web_sessions AS session
          JOIN public.user_account_security AS account
            ON account.user_id = session.user_id
          JOIN LATERAL public.lock_active_external_identity_lifecycle(
            session.user_id, session.issuer, session.subject
          ) AS lifecycle
            ON lifecycle.version = session.identity_lifecycle_version
           AND lifecycle.session_security_generation = session.user_session_security_generation
         WHERE session.session_id_hash = session_hash
           AND session.user_id = p_actor_user_id
           AND session.issuer = claims->>'oidc_issuer'
           AND session.subject = claims->>'oidc_subject'
           AND session.revoked_at IS NULL
           AND session.idle_expires_at > clock_timestamp()
           AND session.absolute_expires_at > clock_timestamp()
           AND account.status = 'active'
      ) INTO active_session;
      IF NOT active_session THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.platform_finance_mfa_assertion_uses (
        jti, actor_user_id, permission_key, operation, resource_id,
        transaction_id, backend_pid, expires_at
      ) VALUES (
        assertion_id, p_actor_user_id, p_permission, p_operation, p_resource_id,
        pg_current_xact_id(), pg_backend_pid(), to_timestamp(expires_at)
      )
      ON CONFLICT (jti) DO NOTHING;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Platform finance MFA assertion denied' USING ERRCODE = '42501';
      END IF;
    END;
    $function$;
    ALTER FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_finance_mfa_verify_assertion(text, text, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    -- Retain the original SECURITY DEFINER bodies as executor-only inner
    -- functions. The public finance entry points below become assertion gates.
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid)
      RENAME TO platform_verify_payment_unchecked_v1;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text)
      RENAME TO platform_reject_payment_unchecked_v1;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid)
      RENAME TO platform_list_payment_submissions_unchecked_v1;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid)
      RENAME TO platform_get_payment_submission_unchecked_v1;
    ALTER FUNCTION public.platform_list_settlements(uuid)
      RENAME TO platform_list_settlements_unchecked_v1;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      RENAME TO platform_list_seller_payment_instructions_unchecked_v1;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text)
      RENAME TO platform_review_seller_payment_instruction_unchecked_v1;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid)
      RENAME TO platform_list_buyer_payment_receipts_unchecked_v1;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid)
      RENAME TO platform_get_buyer_receipt_content_ref_unchecked_v1;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)
      RENAME TO platform_review_buyer_payment_receipt_unchecked_v1;

    REVOKE ALL ON FUNCTION public.platform_verify_payment_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_reject_payment_unchecked_v1(uuid, uuid, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_settlements_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction_unchecked_v1(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref_unchecked_v1(uuid, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt_unchecked_v1(uuid, uuid, text, text, uuid)
      FROM PUBLIC, infinyx_app, infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_verify_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.verify', 'platform_verify_payment', p_payment_submission_id
      );
      RETURN public.platform_verify_payment_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_verify_payment(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_reject_payment(
      p_actor_user_id uuid, p_payment_submission_id uuid, p_rejection_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.reject', 'platform_reject_payment', p_payment_submission_id
      );
      RETURN public.platform_reject_payment_unchecked_v1(
        p_actor_user_id, p_payment_submission_id, p_rejection_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_reject_payment(uuid, uuid, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_payment_submissions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_list_payment_submissions', NULL
      );
      RETURN public.platform_list_payment_submissions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_payment_submissions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_payment_submission(
      p_actor_user_id uuid, p_payment_submission_id uuid,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.payment.read', 'platform_get_payment_submission', p_payment_submission_id
      );
      RETURN public.platform_get_payment_submission_unchecked_v1(p_actor_user_id, p_payment_submission_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_payment_submission(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_settlements(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.settlement.read', 'platform_list_settlements', NULL
      );
      RETURN public.platform_list_settlements_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_settlements(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_settlements(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_seller_payment_instructions', NULL
      );
      RETURN public.platform_list_seller_payment_instructions_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid, p_decision text, p_reason text,
      p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_seller_payment_instruction.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_seller_payment_instruction.reject';
      ELSE
        RAISE EXCEPTION 'Invalid payment instruction decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_payment_instruction_id
      );
      RETURN public.platform_review_seller_payment_instruction_unchecked_v1(
        p_actor_user_id, p_payment_instruction_id, p_decision, p_reason
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid, uuid, text, text, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_list_buyer_payment_receipts(
      p_actor_user_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_list_buyer_payment_receipts', NULL
      );
      RETURN public.platform_list_buyer_payment_receipts_unchecked_v1(p_actor_user_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_list_buyer_payment_receipts(uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_get_buyer_receipt_content_ref(
      p_actor_user_id uuid, p_receipt_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    BEGIN
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        'platform.finance.buyer.payment.read', 'platform_get_buyer_receipt_content_ref', p_receipt_id
      );
      RETURN public.platform_get_buyer_receipt_content_ref_unchecked_v1(p_actor_user_id, p_receipt_id);
    END;
    $function$;
    ALTER FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_get_buyer_receipt_content_ref(uuid, uuid, text, text)
      TO infinyx_platform_finance_api;

    CREATE FUNCTION public.platform_review_buyer_payment_receipt(
      p_actor_user_id uuid, p_receipt_id uuid, p_decision text, p_reason text,
      p_correlation_id uuid, p_mfa_payload text, p_mfa_signature text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $function$
    DECLARE permission text;
      operation text;
    BEGIN
      IF p_decision = 'verify' THEN
        permission := 'platform.finance.buyer.payment.verify';
        operation := 'platform_review_buyer_payment_receipt.verify';
      ELSIF p_decision = 'reject' THEN
        permission := 'platform.finance.buyer.payment.reject';
        operation := 'platform_review_buyer_payment_receipt.reject';
      ELSE
        RAISE EXCEPTION 'Invalid buyer receipt decision' USING ERRCODE = '22023';
      END IF;
      PERFORM public.platform_finance_mfa_verify_assertion(
        p_mfa_payload, p_mfa_signature, p_actor_user_id,
        permission, operation, p_receipt_id
      );
      RETURN public.platform_review_buyer_payment_receipt_unchecked_v1(
        p_actor_user_id, p_receipt_id, p_decision, p_reason, p_correlation_id
      );
    END;
    $function$;
    ALTER FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      OWNER TO infinyx_platform_finance_executor;
    REVOKE ALL ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      FROM PUBLIC, infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid, text, text)
      TO infinyx_platform_finance_api;

    DO $finance_mfa_acl$
    BEGIN
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_app',
        'public.platform_finance_mfa_verify_assertion(text,text,uuid,text,text,uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'MFA verifier must remain inaccessible to application and finance login roles';
      END IF;
      IF has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_signing_keys', 'SELECT')
         OR has_table_privilege('infinyx_platform_finance_api', 'public.platform_finance_mfa_assertion_uses', 'SELECT') THEN
        RAISE EXCEPTION 'Finance API role must not read MFA key or replay tables';
      END IF;
      IF has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_payment_submissions_unchecked_v1(uuid)',
        'EXECUTE'
      ) OR has_function_privilege(
        'infinyx_platform_finance_api',
        'public.platform_list_buyer_payment_receipts_unchecked_v1(uuid)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'Finance API role retains access to unchecked finance functions';
      END IF;
    END;
    $finance_mfa_acl$;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 053 is forward-only: reverting would re-expose direct SQL finance entry points without database-verifiable MFA.'
  );
};
