exports.shorthands = undefined;

/**
 * The manual deposit verifier serializes verification against the immutable
 * order row with SELECT ... FOR UPDATE. PostgreSQL requires UPDATE privilege
 * on at least one column for that row-locking clause. Grant only the immutable
 * order_id column to the non-login finance executor; the application role
 * receives no additional privilege and existing order immutability triggers
 * continue to reject changes.
 */
exports.up = pgm => pgm.sql(`
  GRANT UPDATE (order_id) ON public.orders TO infinyx_platform_finance_executor;
`);

exports.down = () => {
  throw new Error('Migration 168 is forward-only to preserve least-privilege deposit verification locking.');
};
