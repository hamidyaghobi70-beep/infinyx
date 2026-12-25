exports.shorthands = undefined;

/**
 * Permit the audited private refund-evidence view event without weakening
 * the append-only audit log or removing any previously accepted reason code.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regclass('public.security_audit_events') IS NULL
       OR NOT EXISTS (
         SELECT 1
           FROM pg_catalog.pg_constraint c
          WHERE c.conrelid = 'public.security_audit_events'::regclass
            AND c.conname = 'security_audit_reason_code_check'
            AND c.contype = 'c'
       ) THEN
      RAISE EXCEPTION 'Security audit reason-code constraint is missing';
    END IF;
  END;
  $preflight$;

  ALTER TABLE public.security_audit_events
    DROP CONSTRAINT security_audit_reason_code_check;

  ALTER TABLE public.security_audit_events
    ADD CONSTRAINT security_audit_reason_code_check
    CHECK (reason_code IS NULL OR reason_code IN (
      'invalid_identity', 'unknown_identity', 'expired_session',
      'revoked_session', 'csrf_origin_mismatch', 'csrf_token_invalid',
      'inactive_membership', 'permission_missing', 'cross_tenant_access',
      'account_inactive', 'policy_rejected', 'operation_failed',
      'merchant_suspended', 'manual_refund_evidence_viewed'
    ));
`);

exports.down = () => {
  throw new Error(
    'Migration 140 is forward-only: rolling back would invalidate recorded refund-evidence audit events.'
  );
};
