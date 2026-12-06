exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE rinovyx_merchant_service_suspensions
      ADD COLUMN cutoff_at timestamptz;

    -- Existing records predate the explicit policy reference. Preserve their
    -- prior invariant by treating their recorded execution time as cutoff.
    UPDATE rinovyx_merchant_service_suspensions
       SET cutoff_at = suspended_at
     WHERE cutoff_at IS NULL;

    ALTER TABLE rinovyx_merchant_service_suspensions
      ALTER COLUMN cutoff_at SET NOT NULL;

    ALTER TABLE rinovyx_merchant_service_suspensions
      DROP CONSTRAINT rinovyx_merchant_service_suspensions_check;

    ALTER TABLE rinovyx_merchant_service_suspensions
      ADD CONSTRAINT rinovyx_suspension_minimum_after_cutoff
      CHECK (minimum_until >= cutoff_at);
  `);
};

exports.down = pgm => {
  pgm.sql(`
    -- Restore the legacy invariant safely before removing the policy column.
    UPDATE rinovyx_merchant_service_suspensions
       SET minimum_until = GREATEST(minimum_until, suspended_at);

    ALTER TABLE rinovyx_merchant_service_suspensions
      DROP CONSTRAINT IF EXISTS rinovyx_suspension_minimum_after_cutoff;

    ALTER TABLE rinovyx_merchant_service_suspensions
      DROP COLUMN IF EXISTS cutoff_at;

    ALTER TABLE rinovyx_merchant_service_suspensions
      ADD CONSTRAINT rinovyx_merchant_service_suspensions_check
      CHECK (minimum_until >= suspended_at);
  `);
};
