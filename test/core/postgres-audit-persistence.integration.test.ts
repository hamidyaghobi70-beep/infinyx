import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { AuditPersistenceError, type AuditEvent } from "../../src/core/audit-persistence.js";
import { PostgresAuditPersistence } from "../../src/core/postgres-audit-persistence.js";

const databaseUrl = process.env.DATABASE_URL;
const pool = databaseUrl ? new Pool({ connectionString: databaseUrl, max: 2 }) : undefined;
const store = pool ? new PostgresAuditPersistence(pool) : undefined;
const createdEventIds: string[] = [];

function makeEvent(): AuditEvent {
  const id = `test-audit-${randomUUID()}`;
  createdEventIds.push(id);
  return {
    eventId: id,
    schemaVersion: 1,
    eventType: "protected-operation.intent",
    operationId: `op-${randomUUID()}`,
    operationDefinitionId: "test.operation.v1",
    occurredAt: new Date().toISOString(),
    payload: {}
  };
}

describe.skipIf(!databaseUrl)("PostgresAuditPersistence", () => {
  beforeAll(async () => {
    const result = await pool!.query("SELECT to_regclass('public.rinovyx_protected_operation_audit_events') AS table_name");
    expect(result.rows[0]?.table_name).toBe("rinovyx_protected_operation_audit_events");
  });

  afterEach(async () => {
    if (createdEventIds.length) {
      await pool!.query(
        "DELETE FROM public.rinovyx_protected_operation_audit_events WHERE event_id = ANY($1::text[])",
        [createdEventIds.splice(0)]
      );
    }
  });

  afterAll(async () => {
    await store?.close();
    await pool?.end();
  });

  it("acknowledges only after the committed event can be read back", async () => {
    const event = makeEvent();
    const receipt = await store!.append(event);
    expect(receipt).toMatchObject({
      status: "committed",
      eventId: event.eventId,
      sequence: expect.any(Number)
    });
    await expect(store!.readByEventId(event.eventId)).resolves.toMatchObject({
      ...event,
      sequence: receipt.sequence,
      recordedAt: expect.any(String)
    });
  });

  it("reconciles an identical retry and rejects event ID reuse with different content", async () => {
    const event = makeEvent();
    const first = await store!.append(event);
    await expect(store!.append({ ...event, payload: {} })).resolves.toEqual({
      status: "already_committed",
      eventId: event.eventId,
      sequence: first.sequence,
      committedAt: first.committedAt
    });
    await expect(store!.append({ ...event, operationDefinitionId: "test.operation.v2" }))
      .rejects.toMatchObject({ code: "AUDIT_EVENT_ID_CONFLICT" });
  });

  it("rejects unapproved payload fields before reaching PostgreSQL", async () => {
    const event = makeEvent();
    await expect(store!.append({
      ...event,
      payload: { actorId: "must-not-be-persisted" }
    })).rejects.toBeInstanceOf(AuditPersistenceError);
    await expect(store!.readByEventId(event.eventId)).resolves.toBeNull();
  });

  it("starts only with the dedicated least-privilege runtime login", async () => {
    await expect(store!.assertReady()).rejects.toMatchObject({
      code: "AUDIT_STORAGE_UNAVAILABLE"
    });

    const client = await pool!.connect();
    const runtimeStore = new PostgresAuditPersistence(client);
    try {
      await client.query("SET ROLE rinovyx_runtime");
      await expect(runtimeStore.assertReady()).resolves.toBeUndefined();
      const event = makeEvent();
      const receipt = await runtimeStore.append(event);
      expect(receipt).toMatchObject({
        status: "committed",
        eventId: event.eventId
      });
      await expect(runtimeStore.readByEventId(event.eventId)).resolves.toMatchObject({
        eventId: event.eventId,
        sequence: receipt.sequence
      });
    } finally {
      await runtimeStore.close();
      await client.query("RESET ROLE");
      client.release();
    }
  });

  it("enforces RLS and append-only application privileges", async () => {
    const result = await pool!.query(`
      SELECT c.relrowsecurity, c.relforcerowsecurity,
        has_schema_privilege('rinovyx_runtime', 'public', 'USAGE') AS runtime_can_use_schema,
        has_table_privilege('infinyx_app', c.oid, 'SELECT') AS can_select,
        has_table_privilege('infinyx_app', c.oid, 'INSERT') AS can_insert,
        has_table_privilege('infinyx_app', c.oid, 'UPDATE') AS can_update,
        has_table_privilege('infinyx_app', c.oid, 'DELETE') AS can_delete,
        has_table_privilege('infinyx_app', c.oid, 'TRUNCATE') AS can_truncate,
        has_table_privilege('rinovyx_runtime', c.oid, 'SELECT') AS runtime_can_select,
        has_table_privilege('rinovyx_runtime', c.oid, 'INSERT') AS runtime_can_insert,
        has_table_privilege('rinovyx_runtime', c.oid, 'UPDATE') AS runtime_can_update,
        has_table_privilege('rinovyx_runtime', c.oid, 'DELETE') AS runtime_can_delete,
        has_sequence_privilege(
          'infinyx_app',
          pg_catalog.pg_get_serial_sequence(c.oid::regclass::text, 'sequence'),
          'USAGE'
        ) AS app_can_use_audit_sequence,
        has_sequence_privilege(
          'rinovyx_runtime',
          pg_catalog.pg_get_serial_sequence(c.oid::regclass::text, 'sequence'),
          'USAGE'
        ) AS runtime_can_use_audit_sequence
      FROM pg_catalog.pg_class c
      WHERE c.oid = 'public.rinovyx_protected_operation_audit_events'::regclass
    `);
    expect(result.rows[0]).toMatchObject({
      relrowsecurity: true,
      relforcerowsecurity: true,
      runtime_can_use_schema: true,
      can_select: true,
      can_insert: true,
      can_update: false,
      can_delete: false,
      can_truncate: false,
      runtime_can_select: true,
      runtime_can_insert: true,
      runtime_can_update: false,
      runtime_can_delete: false,
      app_can_use_audit_sequence: false,
      runtime_can_use_audit_sequence: false
    });
  });
});
