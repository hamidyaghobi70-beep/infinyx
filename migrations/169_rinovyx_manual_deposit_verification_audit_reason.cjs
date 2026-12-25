exports.shorthands = undefined;

/**
 * Adds the audited reason emitted by the authorized manual deposit verifier.
 * The reason is part of the constrained security-audit vocabulary and must be
 * admitted by the database before the verifier can commit its audit event.
 */
exports.up = pgm => pgm.sql(`
  ALTER TABLE public.security_audit_events
    DROP CONSTRAINT security_audit_reason_code_check;

  ALTER TABLE public.security_audit_events
    ADD CONSTRAINT security_audit_reason_code_check
    CHECK (reason_code IS NULL OR reason_code IN (
      'invalid_identity', 'unknown_identity', 'expired_session',
      'revoked_session', 'csrf_origin_mismatch', 'csrf_token_invalid',
      'inactive_membership', 'permission_missing', 'cross_tenant_access',
      'account_inactive', 'policy_rejected', 'operation_failed',
      'merchant_suspended', 'manual_deposit_verified', 'manual_refund_evidence_viewed'
    ));
`);

exports.down = () => {
  throw new Error('Migration 169 is forward-only to preserve manual deposit verification audit events.');
};
