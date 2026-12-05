exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE FUNCTION prevent_tenant_governance_audit_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $function$
    BEGIN
      RAISE EXCEPTION 'Tenant governance audit events are append-only';
    END;
    $function$;

    CREATE TRIGGER tenant_membership_audit_events_immutable
      BEFORE UPDATE OR DELETE ON tenant_membership_audit_events
      FOR EACH ROW EXECUTE FUNCTION prevent_tenant_governance_audit_mutation();

    CREATE TRIGGER tenant_invitation_audit_events_immutable
      BEFORE UPDATE OR DELETE ON tenant_invitation_audit_events
      FOR EACH ROW EXECUTE FUNCTION prevent_tenant_governance_audit_mutation();

    REVOKE ALL ON FUNCTION prevent_tenant_governance_audit_mutation() FROM PUBLIC;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      IF EXISTS (SELECT 1 FROM tenant_membership_audit_events)
         OR EXISTS (SELECT 1 FROM tenant_invitation_audit_events) THEN
        RAISE EXCEPTION 'Refusing to remove append-only protection while tenant governance audit history exists';
      END IF;
    END;
    $preflight$;

    DROP TRIGGER tenant_invitation_audit_events_immutable
      ON tenant_invitation_audit_events;
    DROP TRIGGER tenant_membership_audit_events_immutable
      ON tenant_membership_audit_events;
    DROP FUNCTION prevent_tenant_governance_audit_mutation();
  `);
};
