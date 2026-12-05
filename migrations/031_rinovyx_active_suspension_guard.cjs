exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    -- At most one active suspension per merchant. Historical rows remain immutable
    -- except for the single audited lift transition.
    CREATE UNIQUE INDEX rinovyx_one_active_suspension_per_tenant
      ON rinovyx_merchant_service_suspensions(tenant_id)
      WHERE lifted_at IS NULL;
  `);
};

exports.down = pgm => {
  pgm.sql(`
    DROP INDEX IF EXISTS rinovyx_one_active_suspension_per_tenant;
  `);
};
