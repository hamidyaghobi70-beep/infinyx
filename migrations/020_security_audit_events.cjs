exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE security_audit_events (
      event_id uuid PRIMARY KEY,
      event_type varchar(48) NOT NULL,
      outcome varchar(16) NOT NULL,
      correlation_id uuid NOT NULL,
      actor_user_id uuid,
      tenant_id text,
      resource_type varchar(64),
      resource_id varchar(256),
      reason_code varchar(48),
      occurred_at timestamptz NOT NULL,
      CONSTRAINT security_audit_event_type_check CHECK (
        event_type IN (
          'authentication.succeeded', 'authentication.failed',
          'session.created', 'session.revoked', 'csrf.rejected',
          'authorization.denied', 'tenant.access.denied',
          'membership.changed', 'identity.linked', 'identity.unlinked',
          'account.recovered', 'privileged.action'
        )
      ),
      CONSTRAINT security_audit_outcome_check
        CHECK (outcome IN ('succeeded', 'denied', 'failed')),
      CONSTRAINT security_audit_tenant_length
        CHECK (tenant_id IS NULL OR char_length(tenant_id) BETWEEN 1 AND 256),
      CONSTRAINT security_audit_resource_type_check
        CHECK (resource_type IS NULL OR resource_type ~ '^[a-z][a-z0-9._-]{0,63}$'),
      CONSTRAINT security_audit_resource_id_length
        CHECK (resource_id IS NULL OR char_length(resource_id) BETWEEN 1 AND 256),
      CONSTRAINT security_audit_reason_code_check
        CHECK (reason_code IS NULL OR reason_code IN (
          'invalid_identity', 'unknown_identity', 'expired_session',
          'revoked_session', 'csrf_origin_mismatch', 'csrf_token_invalid',
          'inactive_membership', 'permission_missing', 'cross_tenant_access',
          'account_inactive', 'policy_rejected', 'operation_failed'
        ))
    );

    CREATE INDEX security_audit_tenant_history_idx
      ON security_audit_events (tenant_id, occurred_at DESC);
    CREATE INDEX security_audit_actor_history_idx
      ON security_audit_events (actor_user_id, occurred_at DESC);

    CREATE FUNCTION reject_security_audit_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $function$
    BEGIN
      RAISE EXCEPTION 'Security audit events are append-only';
    END;
    $function$;

    CREATE TRIGGER security_audit_append_only
      BEFORE UPDATE OR DELETE ON security_audit_events
      FOR EACH ROW EXECUTE FUNCTION reject_security_audit_mutation();

    ALTER TABLE security_audit_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE security_audit_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY security_audit_tenant_scope ON security_audit_events
      USING (
        tenant_id IS NOT DISTINCT FROM
        NULLIF(current_setting('app.tenant_id', true), '')
      )
      WITH CHECK (
        tenant_id IS NOT DISTINCT FROM
        NULLIF(current_setting('app.tenant_id', true), '')
      );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM security_audit_events) THEN
        RAISE EXCEPTION 'Cannot remove security audit history during rollback';
      END IF;
    END $$;

    DROP TABLE security_audit_events;
    DROP FUNCTION reject_security_audit_mutation();
  `);
};
