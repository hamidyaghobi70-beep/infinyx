exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE rinovyx_settlement_payment_submissions
      ADD COLUMN idempotency_key varchar(200);

    UPDATE rinovyx_settlement_payment_submissions
       SET idempotency_key = 'legacy:' || payment_submission_id::text
     WHERE idempotency_key IS NULL;

    ALTER TABLE rinovyx_settlement_payment_submissions
      ALTER COLUMN idempotency_key SET NOT NULL;

    ALTER TABLE rinovyx_settlement_payment_submissions
      ADD CONSTRAINT rinovyx_payment_idempotency_key_shape
      CHECK (idempotency_key = btrim(idempotency_key)
        AND char_length(idempotency_key) BETWEEN 1 AND 200);

    CREATE UNIQUE INDEX rinovyx_payment_idempotency_unique
      ON rinovyx_settlement_payment_submissions (tenant_id, idempotency_key);

    CREATE UNIQUE INDEX rinovyx_one_active_suspension_per_tenant
      ON rinovyx_merchant_service_suspensions (tenant_id)
      WHERE lifted_at IS NULL;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS rinovyx_one_active_suspension_per_tenant;
    DROP INDEX IF EXISTS rinovyx_payment_idempotency_unique;
    ALTER TABLE rinovyx_settlement_payment_submissions
      DROP CONSTRAINT IF EXISTS rinovyx_payment_idempotency_key_shape;
    ALTER TABLE rinovyx_settlement_payment_submissions
      DROP COLUMN IF EXISTS idempotency_key;
  `);
};
