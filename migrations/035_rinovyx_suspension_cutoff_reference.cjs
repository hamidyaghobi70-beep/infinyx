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

exports.down = () => {
  throw new Error(
    "Migration 035 is forward-only: rolling back would discard the stored suspension cutoff reference. Use a separately reviewed forward corrective migration."
  );
};
