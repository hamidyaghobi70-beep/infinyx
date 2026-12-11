exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE rinovyx_meta_oauth_transactions (
      state_hash bytea PRIMARY KEY,
      provider text NOT NULL,
      tenant_id text NOT NULL,
      initiating_user_id text NOT NULL,
      encrypted_code_verifier bytea NOT NULL,
      redirect_uri text NOT NULL,
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT rinovyx_meta_oauth_state_hash_length
        CHECK (octet_length(state_hash) = 32),
      CONSTRAINT rinovyx_meta_oauth_provider
        CHECK (provider IN ('instagram_login', 'messenger_api')),
      CONSTRAINT rinovyx_meta_oauth_tenant_fk
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE,
      CONSTRAINT rinovyx_meta_oauth_user_id_length
        CHECK (char_length(initiating_user_id) BETWEEN 1 AND 256),
      CONSTRAINT rinovyx_meta_oauth_encrypted_verifier_length
        CHECK (octet_length(encrypted_code_verifier) BETWEEN 1 AND 4096),
      CONSTRAINT rinovyx_meta_oauth_redirect_uri_https
        CHECK (redirect_uri ~ '^https://' AND position('#' in redirect_uri) = 0),
      CONSTRAINT rinovyx_meta_oauth_expiry_after_creation
        CHECK (expires_at > created_at),
      CONSTRAINT rinovyx_meta_oauth_consumed_after_creation
        CHECK (consumed_at IS NULL OR consumed_at >= created_at)
    );

    CREATE INDEX rinovyx_meta_oauth_expiry_idx
      ON rinovyx_meta_oauth_transactions (expires_at);

    ALTER TABLE rinovyx_meta_oauth_transactions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_meta_oauth_transactions FORCE ROW LEVEL SECURITY;

    CREATE POLICY rinovyx_meta_oauth_tenant_scope
      ON rinovyx_meta_oauth_transactions
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON TABLE rinovyx_meta_oauth_transactions FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE
      ON TABLE rinovyx_meta_oauth_transactions TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 056 is forward-only; OAuth transaction history must not be silently discarded.');
};
