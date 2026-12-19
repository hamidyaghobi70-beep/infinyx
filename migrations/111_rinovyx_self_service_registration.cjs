exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE user_onboarding_profiles (
      user_id uuid PRIMARY KEY
        REFERENCES users (id) ON DELETE RESTRICT,
      account_type varchar(16) NOT NULL,
      display_name varchar(160) NOT NULL,
      email varchar(320) NOT NULL,
      status varchar(24) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT user_onboarding_profiles_type_check
        CHECK (account_type IN ('buyer', 'seller')),
      CONSTRAINT user_onboarding_profiles_status_check
        CHECK (status IN ('active', 'pending_review', 'suspended')),
      CONSTRAINT user_onboarding_profiles_name_check
        CHECK (char_length(display_name) BETWEEN 1 AND 160),
      CONSTRAINT user_onboarding_profiles_email_check
        CHECK (email = lower(btrim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+

    CREATE UNIQUE INDEX user_onboarding_profiles_email_unique
      ON user_onboarding_profiles (email);

    CREATE INDEX user_onboarding_profiles_type_status_idx
      ON user_onboarding_profiles (account_type, status, created_at);

    CREATE FUNCTION public.rinovyx_register_account(
      p_issuer text,
      p_subject text,
      p_display_name text,
      p_email text,
      p_account_type text
    )
    RETURNS uuid
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      new_user_id uuid;
      normalized_email text;
      normalized_name text;
      profile_status text;
    BEGIN
      normalized_email := lower(btrim(p_email));
      normalized_name := btrim(p_display_name);
      IF p_issuer IS NULL OR p_issuer !~ '^https://[^[:space:]]+$'
         OR char_length(p_issuer) > 2048
         OR p_subject IS NULL OR char_length(p_subject) NOT BETWEEN 1 AND 512
         OR p_subject ~ '[[:cntrl:]]'
         OR p_account_type IS NULL OR p_account_type NOT IN ('buyer', 'seller')
         OR normalized_name IS NULL OR char_length(normalized_name) NOT BETWEEN 1 AND 160
         OR normalized_name ~ '[[:cntrl:]]'
         OR normalized_email IS NULL OR char_length(normalized_email) NOT BETWEEN 5 AND 320
         OR normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN
        RAISE EXCEPTION 'Invalid self-service account registration'
          USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.users DEFAULT VALUES RETURNING id INTO new_user_id;
      INSERT INTO public.user_external_identities (user_id, issuer, subject)
        VALUES (new_user_id, p_issuer, p_subject);
      profile_status := CASE WHEN p_account_type = 'seller' THEN 'pending_review' ELSE 'active' END;
      INSERT INTO public.user_onboarding_profiles
        (user_id, account_type, display_name, email, status)
      VALUES (new_user_id, p_account_type, normalized_name, normalized_email, profile_status);
      RETURN new_user_id;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_register_account(text, text, text, text, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_register_account(text, text, text, text, text) TO infinyx_app;
    GRANT SELECT ON public.user_onboarding_profiles TO infinyx_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM user_onboarding_profiles) THEN
        RAISE EXCEPTION 'Refusing to remove registered account profiles';
      END IF;
    END $$;
    REVOKE ALL ON FUNCTION public.rinovyx_register_account(text, text, text, text, text) FROM infinyx_app;
    DROP FUNCTION public.rinovyx_register_account(text, text, text, text, text);
    DROP TABLE user_onboarding_profiles;
  `);
};
)
    );

    CREATE UNIQUE INDEX user_onboarding_profiles_email_unique
      ON user_onboarding_profiles (email);

    CREATE INDEX user_onboarding_profiles_type_status_idx
      ON user_onboarding_profiles (account_type, status, created_at);

    CREATE FUNCTION public.rinovyx_register_account(
      p_issuer text,
      p_subject text,
      p_display_name text,
      p_email text,
      p_account_type text
    )
    RETURNS uuid
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      new_user_id uuid;
      normalized_email text;
      normalized_name text;
      profile_status text;
    BEGIN
      normalized_email := lower(btrim(p_email));
      normalized_name := btrim(p_display_name);
      IF p_issuer IS NULL OR p_issuer !~ '^https://[^[:space:]]+$'
         OR char_length(p_issuer) > 2048
         OR p_subject IS NULL OR char_length(p_subject) NOT BETWEEN 1 AND 512
         OR p_subject ~ '[[:cntrl:]]'
         OR p_account_type IS NULL OR p_account_type NOT IN ('buyer', 'seller')
         OR normalized_name IS NULL OR char_length(normalized_name) NOT BETWEEN 1 AND 160
         OR normalized_name ~ '[[:cntrl:]]'
         OR normalized_email IS NULL OR char_length(normalized_email) NOT BETWEEN 5 AND 320
         OR normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN
        RAISE EXCEPTION 'Invalid self-service account registration'
          USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.users DEFAULT VALUES RETURNING id INTO new_user_id;
      INSERT INTO public.user_external_identities (user_id, issuer, subject)
        VALUES (new_user_id, p_issuer, p_subject);
      profile_status := CASE WHEN p_account_type = 'seller' THEN 'pending_review' ELSE 'active' END;
      INSERT INTO public.user_onboarding_profiles
        (user_id, account_type, display_name, email, status)
      VALUES (new_user_id, p_account_type, normalized_name, normalized_email, profile_status);
      RETURN new_user_id;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_register_account(text, text, text, text, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_register_account(text, text, text, text, text) TO infinyx_app;
    GRANT SELECT ON public.user_onboarding_profiles TO infinyx_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM user_onboarding_profiles) THEN
        RAISE EXCEPTION 'Refusing to remove registered account profiles';
      END IF;
    END $$;
    REVOKE ALL ON FUNCTION public.rinovyx_register_account(text, text, text, text, text) FROM infinyx_app;
    DROP FUNCTION public.rinovyx_register_account(text, text, text, text, text);
    DROP TABLE user_onboarding_profiles;
  `);
};
