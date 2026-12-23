exports.shorthands = undefined;

/**
 * Retires database entry points used only by the superseded seller-paid
 * commission review, settlement and payment-submission workflow.
 * Buyer deposit verification and platform-share refunds use separate
 * migration-131/156 functions and remain available.
 */
exports.up = pgm => pgm.sql(`
  REVOKE ALL ON FUNCTION public.platform_list_due_commission_reviews(uuid) FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.platform_list_settlements(uuid) FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.platform_list_payment_submissions(uuid) FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.platform_get_payment_submission(uuid, uuid) FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.platform_verify_payment(uuid, uuid) FROM PUBLIC, infinyx_app;
  REVOKE ALL ON FUNCTION public.platform_reject_payment(uuid, uuid, text) FROM PUBLIC, infinyx_app;
`);

exports.down = () => {
  throw new Error('Migration 158 is forward-only: retired seller-remittance privileges must not be restored.');
};
