exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE rinovyx_settlement_payment_submissions
      ADD COLUMN submitted_by_user_id uuid;

    -- Existing submissions cannot be safely attributed retrospectively.
    -- Runtime verification therefore fails closed for rows with a NULL actor.
    ALTER TABLE rinovyx_settlement_payment_submissions
      ADD CONSTRAINT rinovyx_payment_submitter_verifier_distinct
      CHECK (
        verified_by_user_id IS NULL OR
        submitted_by_user_id IS NULL OR
        verified_by_user_id <> submitted_by_user_id
      );
  `);
};

exports.down = pgm => {
  pgm.sql(`
    ALTER TABLE rinovyx_settlement_payment_submissions
      DROP CONSTRAINT IF EXISTS rinovyx_payment_submitter_verifier_distinct;
    ALTER TABLE rinovyx_settlement_payment_submissions
      DROP COLUMN IF EXISTS submitted_by_user_id;
  `);
};
