exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE security_audit_events
      DROP CONSTRAINT security_audit_reason_code_check;

    ALTER TABLE security_audit_events
      ADD CONSTRAINT security_audit_reason_code_check
      CHECK (reason_code IS NULL OR reason_code IN (
        'invalid_identity', 'unknown_identity', 'expired_session',
        'revoked_session', 'csrf_origin_mismatch', 'csrf_token_invalid',
        'inactive_membership', 'permission_missing', 'cross_tenant_access',
        'account_inactive', 'policy_rejected', 'operation_failed',
        'merchant_suspended'
      ));
  `);
};

exports.down = () => {
  throw new Error(
    "Migration 040 is forward-only: rolling back would invalidate recorded suspension-denial audit events. Use a separately reviewed forward corrective migration."
  );
};
