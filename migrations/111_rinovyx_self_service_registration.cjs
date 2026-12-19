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
        CHECK (email = lower(btrim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\\.[^[:space:]@]+$'),
      CONSTRAINT user_onboarding_profiles_seller_review_check
        CHECK ((account_type = 'seller' AND status IN ('pending_review', 'suspended'))
            OR (account_type = 'buyer' AND status IN ('active', 'suspended')))
    );

    CREATE UNIQUE INDEX user_onboarding_profiles_email_unique
      ON user_onboarding_profiles (email);

    CREATE INDEX user_onboarding_profiles_type_status_idx
      ON user_onboarding_profiles (account_type, status, created_at);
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
    DROP TABLE user_onboarding_profiles;
  `);
};
