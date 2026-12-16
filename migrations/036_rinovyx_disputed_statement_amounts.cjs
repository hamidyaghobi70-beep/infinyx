exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE rinovyx_daily_settlement_statements
      ADD COLUMN disputed_amount_minor_units bigint NOT NULL DEFAULT 0;
    ALTER TABLE rinovyx_daily_settlement_statements
      ADD CONSTRAINT rinovyx_statement_disputed_amount_nonnegative
      CHECK (disputed_amount_minor_units >= 0);
    ALTER TABLE rinovyx_daily_settlement_statements
      ADD CONSTRAINT rinovyx_statement_disputed_amount_within_due
      CHECK (disputed_amount_minor_units <= amount_due_minor_units);
  `);
};

exports.down = () => {
  throw new Error(
    "Migration 036 is forward-only: rolling back would delete disputed statement amount data. Use a separately reviewed forward corrective migration."
  );
};
