exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE marketing_campaigns
      DROP CONSTRAINT marketing_campaigns_channel,
      ADD CONSTRAINT marketing_campaigns_channel
        CHECK (channel IN ('instagram', 'facebook', 'website', 'referral', 'offline', 'other'));

    ALTER TABLE customers
      DROP CONSTRAINT customers_source_shape,
      ADD CONSTRAINT customers_source_shape
        CHECK (source IN ('manual', 'instagram', 'facebook', 'website', 'referral', 'other', 'unknown'));
  `);
};

exports.down = pgm => {
  pgm.sql(`
    DO $rollback$
    BEGIN
      IF EXISTS (SELECT 1 FROM marketing_campaigns WHERE channel = 'facebook')
         OR EXISTS (SELECT 1 FROM customers WHERE source = 'facebook') THEN
        RAISE EXCEPTION
          'Migration 055 cannot roll back while Facebook campaign or customer-source records exist.';
      END IF;

      ALTER TABLE marketing_campaigns
        DROP CONSTRAINT marketing_campaigns_channel,
        ADD CONSTRAINT marketing_campaigns_channel
          CHECK (channel IN ('instagram', 'website', 'referral', 'offline', 'other'));

      ALTER TABLE customers
        DROP CONSTRAINT customers_source_shape,
        ADD CONSTRAINT customers_source_shape
          CHECK (source IN ('manual', 'instagram', 'website', 'referral', 'other', 'unknown'));
    END;
    $rollback$;
  `);
};
