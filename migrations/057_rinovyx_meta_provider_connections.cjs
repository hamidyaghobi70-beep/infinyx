exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE rinovyx_meta_provider_connections (
      tenant_id text NOT NULL,
      provider text NOT NULL,
      provider_account_id text NOT NULL,
      account_username text,
      encrypted_access_token bytea NOT NULL,
      granted_scopes text[] NOT NULL DEFAULT ARRAY[]::text[],
      token_issued_at timestamptz NOT NULL DEFAULT now(),
      token_expires_at timestamptz NOT NULL,
      CONSTRAINT rinovyx_meta_connection_token_lifetime
        CHECK (token_expires_at > token_issued_at),
      connected_by_user_id text NOT NULL,
      connected_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (tenant_id, provider, provider_account_id),
      CONSTRAINT rinovyx_meta_connection_provider
        CHECK (provider IN ('instagram_login')),
      CONSTRAINT rinovyx_meta_connection_account_id
        CHECK (char_length(provider_account_id) BETWEEN 1 AND 256),
      CONSTRAINT rinovyx_meta_connection_username
        CHECK (account_username IS NULL OR char_length(account_username) BETWEEN 1 AND 128),
      CONSTRAINT rinovyx_meta_connection_token_length
        CHECK (octet_length(encrypted_access_token) BETWEEN 1 AND 8192),
      CONSTRAINT rinovyx_meta_connection_user_length
        CHECK (char_length(connected_by_user_id) BETWEEN 1 AND 256),
      CONSTRAINT rinovyx_meta_connection_tenant_fk
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE CASCADE
    );

    ALTER TABLE rinovyx_meta_provider_connections ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_meta_provider_connections FORCE ROW LEVEL SECURITY;

    CREATE POLICY rinovyx_meta_connection_tenant_scope
      ON rinovyx_meta_provider_connections
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON TABLE rinovyx_meta_provider_connections FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE, DELETE
      ON TABLE rinovyx_meta_provider_connections TO infinyx_app;

    CREATE INDEX rinovyx_meta_connection_expiry_idx
      ON rinovyx_meta_provider_connections (token_expires_at);
  `);
};

exports.down = () => {
  throw new Error('Migration 057 is forward-only; provider credential history must not be silently discarded.');
};
