exports.shorthands = undefined;

/**
 * The commission application path must read existing assessments for
 * idempotency and insert a new immutable assessment. It must not mutate or
 * delete financial assessment history.
 */
exports.up = pgm => {
  pgm.sql(`
    REVOKE ALL ON public.rinovyx_commission_assessments FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_commission_assessments TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_commission_assessments FROM infinyx_app;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 090 is forward-only to preserve least-privilege commission assessment access.'
  );
};
