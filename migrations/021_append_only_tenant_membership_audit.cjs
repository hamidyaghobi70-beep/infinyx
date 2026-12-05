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

    CREATE FUNCTION prevent_tenant_governance_record_delete()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $function$
    BEGIN
      RAISE EXCEPTION 'Tenant governance records are retained; use a lifecycle transition';
    END;
    $function$;

    CREATE TRIGGER tenant_membership_delete_guard
      BEFORE DELETE ON tenant_memberships
      FOR EACH ROW EXECUTE FUNCTION prevent_tenant_governance_record_delete();

    CREATE TRIGGER tenant_invitation_delete_guard
      BEFORE DELETE ON tenant_invitations
      FOR EACH ROW EXECUTE FUNCTION prevent_tenant_governance_record_delete();

    REVOKE ALL ON FUNCTION prevent_tenant_governance_record_delete() FROM PUBLIC;
    REVOKE ALL ON FUNCTION prevent_tenant_governance_audit_mutation() FROM PUBLIC;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      IF EXISTS (SELECT 1 FROM tenant_membership_audit_events)
         OR EXISTS (SELECT 1 FROM tenant_invitation_audit_events)
         OR EXISTS (SELECT 1 FROM tenant_memberships)
         OR EXISTS (SELECT 1 FROM tenant_invitations) THEN
        RAISE EXCEPTION 'Refusing to remove tenant governance retention protections while records or audit history exist';
      END IF;
    END;
    $preflight$;

    DROP TRIGGER tenant_invitation_delete_guard ON tenant_invitations;
    DROP TRIGGER tenant_membership_delete_guard ON tenant_memberships;
    DROP FUNCTION prevent_tenant_governance_record_delete();

    DROP TRIGGER tenant_invitation_audit_events_immutable
      ON tenant_invitation_audit_events;
    DROP TRIGGER tenant_membership_audit_events_immutable
      ON tenant_membership_audit_events;
    DROP FUNCTION prevent_tenant_governance_audit_mutation();
  `);
};
