exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    -- The verified user's directory policy must expose their own inactive
    -- membership history so authorization can detect a newer suspended or
    -- removed generation. The directory endpoint still returns active
    -- workspaces only; this policy does not grant writes or cross-user reads.
    DROP POLICY tenant_memberships_user_directory_select ON tenant_memberships;
    CREATE POLICY tenant_memberships_user_directory_select
      ON tenant_memberships
      FOR SELECT
      USING (
        internal_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP POLICY tenant_memberships_user_directory_select ON tenant_memberships;
    CREATE POLICY tenant_memberships_user_directory_select
      ON tenant_memberships
      FOR SELECT
      USING (
        status = 'active'
        AND internal_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      );
  `);
};
