exports.shorthands = undefined;

/**
 * Grants the tenant application role only the operations exercised by the
 * merchant commission assessment and direct-settlement statement workflows.
 * All listed tables retain their tenant RLS policies; append-only evidence
 * remains non-mutable by the application role.
 */
exports.up = pgm => {
  pgm.sql(`
    REVOKE ALL ON public.rinovyx_daily_settlement_statements FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE ON public.rinovyx_daily_settlement_statements TO infinyx_app;
    REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_daily_settlement_statements FROM infinyx_app;

    REVOKE ALL ON public.rinovyx_daily_settlement_items FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_daily_settlement_items TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_daily_settlement_items FROM infinyx_app;

    REVOKE ALL ON public.rinovyx_daily_settlement_adjustment_allocations FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_daily_settlement_adjustment_allocations TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_daily_settlement_adjustment_allocations FROM infinyx_app;

    REVOKE ALL ON public.rinovyx_commission_adjustments FROM PUBLIC;
    GRANT SELECT, UPDATE ON public.rinovyx_commission_adjustments TO infinyx_app;
    REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_commission_adjustments FROM infinyx_app;

    REVOKE ALL ON public.rinovyx_financial_ledger FROM PUBLIC;
    GRANT INSERT ON public.rinovyx_financial_ledger TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_financial_ledger FROM infinyx_app;

    REVOKE ALL ON public.rinovyx_settlement_payment_submissions FROM PUBLIC;
    GRANT SELECT, INSERT ON public.rinovyx_settlement_payment_submissions TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_settlement_payment_submissions FROM infinyx_app;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 092 is forward-only to preserve least-privilege settlement and financial evidence access.'
  );
};
