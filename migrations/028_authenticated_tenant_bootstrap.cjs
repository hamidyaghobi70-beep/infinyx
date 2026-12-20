exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    -- Split tenant RLS by command so a new tenant can be inserted only when
    -- both the tenant selector and verified internal-user context are present.
    -- Existing read, update and delete behavior remains tenant-scoped.
    DROP POLICY tenants_tenant_scope ON tenants;

    CREATE POLICY tenants_tenant_scope_select
      ON tenants FOR SELECT
      USING (id = current_setting('app.tenant_id', true));

    CREATE POLICY tenants_tenant_scope_insert
      ON tenants FOR INSERT
      WITH CHECK (
        id = current_setting('app.tenant_id', true)
        AND NULLIF(current_setting('app.user_id', true), '') ~
          '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      );

    CREATE POLICY tenants_tenant_scope_update
      ON tenants FOR UPDATE
      USING (id = current_setting('app.tenant_id', true))
      WITH CHECK (id = current_setting('app.tenant_id', true));

    CREATE POLICY tenants_tenant_scope_delete
      ON tenants FOR DELETE
      USING (id = current_setting('app.tenant_id', true));
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP POLICY tenants_tenant_scope_delete ON tenants;
    DROP POLICY tenants_tenant_scope_update ON tenants;
    DROP POLICY tenants_tenant_scope_insert ON tenants;
    DROP POLICY tenants_tenant_scope_select ON tenants;

    CREATE POLICY tenants_tenant_scope ON tenants
      USING (id = current_setting('app.tenant_id', true))
      WITH CHECK (id = current_setting('app.tenant_id', true));
  `);
};
