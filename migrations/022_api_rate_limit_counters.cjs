exports.up = (pgm) => {
  pgm.createTable("api_rate_limit_counters", {
    key_hash: { type: "bytea", primaryKey: true },
    total_hits: { type: "integer", notNull: true, default: 0 },
    reset_at: { type: "timestamptz", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") }
  });

  pgm.addConstraint("api_rate_limit_counters", "api_rate_limit_counters_total_hits_nonnegative", {
    check: "total_hits >= 0"
  });

  pgm.createIndex("api_rate_limit_counters", "reset_at", {
    name: "api_rate_limit_counters_reset_at_idx"
  });
};

exports.down = (pgm) => {
  pgm.dropTable("api_rate_limit_counters");
};
