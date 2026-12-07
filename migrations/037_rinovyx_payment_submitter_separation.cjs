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

exports.down = () => {
  throw new Error(
    "Migration 037 is forward-only: rolling back would delete the payment submitter identity evidence. Use a separately reviewed forward corrective migration."
  );
};
