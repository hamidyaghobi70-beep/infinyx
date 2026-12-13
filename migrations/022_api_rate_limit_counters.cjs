exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE api_rate_limit_counters (
      key_hash bytea PRIMARY KEY,
      total_hits integer NOT NULL DEFAULT 0,
      reset_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT api_rate_limit_counters_total_hits_nonnegative
        CHECK (total_hits >= 0)
    );

    CREATE INDEX api_rate_limit_counters_reset_at_idx
      ON api_rate_limit_counters (reset_at);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE api_rate_limit_counters;
  `);
};
