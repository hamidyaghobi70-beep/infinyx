exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    -- User context is set only by the verified-principal directory transaction.
    -- These are SELECT-only permissive policies; existing tenant policies and
    -- every existing write policy remain unchanged.
    CREATE POLICY tenant_memberships_user_directory_select
      ON tenant_memberships
      FOR SELECT
      USING (
        status = 'active'
        AND internal_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      );

    CREATE POLICY tenants_user_directory_select
      ON tenants
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1
            FROM tenant_memberships AS directory_membership
           WHERE directory_membership.tenant_id = tenants.id
             AND directory_membership.status = 'active'
             AND directory_membership.internal_user_id =
                 NULLIF(current_setting('app.user_id', true), '')::uuid
        )
      );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP POLICY tenants_user_directory_select ON tenants;
    DROP POLICY tenant_memberships_user_directory_select ON tenant_memberships;
  `);
};
