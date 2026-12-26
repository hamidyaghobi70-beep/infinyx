exports.shorthands = undefined;

/**
 * Durable append-only Core Audit storage for hosts without persistent disks.
 * The authenticated runtime inherits only SELECT/INSERT through infinyx_app.
 * The migration owner remains separate from the application runtime identity.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_protected_operation_audit_events (
    sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id varchar(200) NOT NULL UNIQUE,
    schema_version integer NOT NULL CHECK (schema_version > 0),
    event_type text NOT NULL CHECK (event_type IN (
      'protected-operation.intent',
      'protected-operation.outcome',
      'protected-operation.cancellation'
    )),
    operation_id varchar(200) NOT NULL,
    operation_definition_id varchar(200) NOT NULL,
    occurred_at text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    CONSTRAINT rinovyx_protected_operation_audit_payload_object
      CHECK (jsonb_typeof(payload) = 'object')
  );

  ALTER TABLE public.rinovyx_protected_operation_audit_events
    ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_protected_operation_audit_events
    FORCE ROW LEVEL SECURITY;

  CREATE POLICY rinovyx_protected_operation_audit_read
    ON public.rinovyx_protected_operation_audit_events
    FOR SELECT TO infinyx_app
    USING (true);
  CREATE POLICY rinovyx_protected_operation_audit_append
    ON public.rinovyx_protected_operation_audit_events
    FOR INSERT TO infinyx_app
    WITH CHECK (true);

  REVOKE ALL PRIVILEGES
    ON TABLE public.rinovyx_protected_operation_audit_events
    FROM PUBLIC;
  REVOKE ALL PRIVILEGES
    ON TABLE public.rinovyx_protected_operation_audit_events
    FROM infinyx_app;
  GRANT SELECT, INSERT
    ON TABLE public.rinovyx_protected_operation_audit_events
    TO infinyx_app;

  DO $audit_sequence_acl$
  DECLARE
    identity_sequence text;
  BEGIN
    identity_sequence := pg_catalog.pg_get_serial_sequence(
      'public.rinovyx_protected_operation_audit_events',
      'sequence'
    );
    IF identity_sequence IS NOT NULL THEN
      EXECUTE format(
        'REVOKE ALL PRIVILEGES ON SEQUENCE %s FROM PUBLIC, infinyx_app',
        identity_sequence::regclass
      );
    END IF;
  END;
  $audit_sequence_acl$;
`);

exports.down = () => {
  throw new Error('Migration 192 is forward-only: durable protected-operation Audit records must never be removed by rollback.');
};
