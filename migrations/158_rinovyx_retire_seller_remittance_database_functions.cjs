exports.shorthands = undefined;

/**
 * Retires database entry points used only by the superseded seller-paid
 * commission review, settlement and payment-submission workflow.
 * Buyer deposit verification and platform-share refunds use separate
 * migration-131/156 functions and remain available.
 */
exports.up = pgm => pgm.sql(`
  GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  SET LOCAL ROLE infinyx_platform_finance_executor;
  REVOKE ALL ON FUNCTION public.platform_list_due_commission_reviews(uuid) FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid) FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid) FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid) FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid) FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text) FROM PUBLIC, infinyx_app;
  RESET ROLE;
  REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER;
  REVOKE ALL ON TABLE
    public.rinovyx_daily_settlement_statements,
    public.rinovyx_daily_settlement_items,
    public.rinovyx_daily_settlement_adjustment_allocations,
    public.rinovyx_commission_adjustments,
    public.rinovyx_commission_disputes,
    public.rinovyx_commission_assessments,
    public.rinovyx_store_commission_rate_rules,
    public.rinovyx_commission_suspension_outbox,
    public.rinovyx_merchant_service_suspensions,
    public.rinovyx_financial_ledger,
    public.rinovyx_settlement_payment_submissions
  FROM PUBLIC, infinyx_app, infinyx_platform_finance_executor;
`);

exports.down = () => {
  throw new Error('Migration 158 is forward-only: retired seller-remittance privileges must not be restored.');
};
