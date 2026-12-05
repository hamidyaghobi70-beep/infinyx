exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    -- Store creation is the sole operation allowed to insert a tenant before
    -- app.tenant_id exists. The API sets app.user_id only from a verified,
    -- UUID-backed AuthenticatedPrincipal in the same transaction.
    CREATE POLICY tenants_authenticated_bootstrap_insert
      ON tenants
      FOR INSERT
      WITH CHECK (
        NULLIF(current_setting('app.user_id', true), '') ~
          '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP POLICY tenants_authenticated_bootstrap_insert ON tenants;
  `);
};
