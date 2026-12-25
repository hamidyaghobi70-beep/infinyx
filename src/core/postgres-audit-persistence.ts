import type { Pool, QueryResultRow } from "pg";
import {
  AUDIT_EVENT_TYPES,
  AuditPersistenceError,
  type AuditAppendReceipt,
  type AuditEvent,
  type AuditPersistencePort,
  type AuditRecord
} from "./audit-persistence.js";

interface AuditRow extends QueryResultRow {
  readonly sequence: string | number;
  readonly event_id: string;
  readonly schema_version: number;
  readonly event_type: string;
  readonly operation_id: string;
  readonly operation_definition_id: string;
  readonly occurred_at: string;
  readonly recorded_at: Date | string;
  readonly payload: Readonly<Record<string, string | number | boolean | null>>;
}

interface AuditReadinessRow extends QueryResultRow {
  readonly role_name: string;
  readonly relrowsecurity: boolean;
  readonly relforcerowsecurity: boolean;
  readonly can_use_schema: boolean;
  readonly can_create_schema: boolean;
  readonly can_select: boolean;
  readonly can_insert: boolean;
  readonly can_update: boolean;
  readonly can_delete: boolean;
  readonly can_truncate: boolean;
  readonly can_use_identity_sequence: boolean;
}

const TABLE = "public.rinovyx_protected_operation_audit_events";
const MAX_PAYLOAD_BYTES = 16 * 1024;
const MAX_PAYLOAD_FIELDS = 32;
const ALLOWED_PAYLOAD_FIELDS: readonly string[] = [];
const SECRET_KEY = /(authorization|cookie|password|passwd|secret|token|credential|api.?key|private.?key|request.?body|response.?body)/i;

/**
 * Append-only PostgreSQL audit adapter for ephemeral/container hosting.
 * The pool is owned by the host composition root and is closed only after
 * Core has drained protected operations. The database role receives SELECT
 * and INSERT only; this adapter never exposes the pool or mutation methods.
 */
export class PostgresAuditPersistence implements AuditPersistencePort {
  #closed = false;

  constructor(private readonly pool: Pick<Pool, "query">) {}

  async assertReady(): Promise<void> {
    this.#assertOpen();
    const result = await this.pool.query<AuditReadinessRow>(`
      SELECT current_user AS role_name,
        c.relrowsecurity,
        c.relforcerowsecurity,
        has_schema_privilege(current_user, 'public', 'USAGE') AS can_use_schema,
        has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_schema,
        has_table_privilege(current_user, c.oid, 'SELECT') AS can_select,
        has_table_privilege(current_user, c.oid, 'INSERT') AS can_insert,
        has_table_privilege(current_user, c.oid, 'UPDATE') AS can_update,
        has_table_privilege(current_user, c.oid, 'DELETE') AS can_delete,
        has_table_privilege(current_user, c.oid, 'TRUNCATE') AS can_truncate,
        COALESCE(has_sequence_privilege(
          current_user,
          pg_catalog.pg_get_serial_sequence(c.oid::regclass::text, 'sequence'),
          'USAGE'
        ), false) AS can_use_identity_sequence
      FROM pg_catalog.pg_class c
      WHERE c.oid = pg_catalog.to_regclass($1)
    `, [TABLE]);
    const state = result.rows[0];
    if (!state || state.role_name !== "rinovyx_runtime" ||
        state.relrowsecurity !== true || state.relforcerowsecurity !== true ||
        state.can_use_schema !== true || state.can_create_schema !== false ||
        state.can_select !== true || state.can_insert !== true ||
        state.can_update !== false || state.can_delete !== false ||
        state.can_truncate !== false || state.can_use_identity_sequence !== false) {
      throw new AuditPersistenceError(
        "AUDIT_STORAGE_UNAVAILABLE",
        "The PostgreSQL Audit table or runtime role does not satisfy the required append-only RLS boundary."
      );
    }
  }

  async append(event: AuditEvent): Promise<AuditAppendReceipt> {
    this.#assertOpen();
    const normalized = normalizeEvent(event);
    const payloadJson = stableJson(normalized.payload);

    let inserted: { rows: AuditRow[] };
    try {
      inserted = await this.pool.query<AuditRow>(`
        INSERT INTO ${TABLE} (
          event_id, schema_version, event_type, operation_id,
          operation_definition_id, occurred_at, payload
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
        ON CONFLICT (event_id) DO NOTHING
        RETURNING sequence, event_id, schema_version, event_type,
                  operation_id, operation_definition_id, occurred_at,
                  recorded_at, payload
      `, [
        normalized.eventId,
        normalized.schemaVersion,
        normalized.eventType,
        normalized.operationId,
        normalized.operationDefinitionId,
        normalized.occurredAt,
        payloadJson
      ]);
    } catch (error) {
      return this.#reconcileAfterWriteError(normalized, payloadJson, error);
    }

    if (inserted.rows.length === 1) {
      let committed: AuditRow | undefined;
      try {
        committed = await this.#find(normalized.eventId);
      } catch (error) {
        throw new AuditPersistenceError(
          "AUDIT_COMMIT_UNKNOWN",
          "The PostgreSQL insert was acknowledged but durable read-back failed.",
          normalized.eventId,
          { cause: error }
        );
      }
      if (!committed || !sameEvent(committed, normalized, payloadJson)) {
        throw new AuditPersistenceError(
          "AUDIT_COMMIT_UNKNOWN",
          "PostgreSQL did not confirm the inserted Audit event after commit.",
          normalized.eventId
        );
      }
      return receipt("committed", committed);
    }

    let existing: AuditRow | undefined;
    try {
      existing = await this.#find(normalized.eventId);
    } catch (error) {
      throw new AuditPersistenceError(
        "AUDIT_COMMIT_UNKNOWN",
        "The event ID conflicted, but its durable contents could not be reconciled.",
        normalized.eventId,
        { cause: error }
      );
    }
    if (!existing) {
      throw new AuditPersistenceError(
        "AUDIT_COMMIT_UNKNOWN",
        "PostgreSQL reported an event ID conflict but the existing event could not be read.",
        normalized.eventId
      );
    }
    if (!sameEvent(existing, normalized, payloadJson)) {
      throw new AuditPersistenceError(
        "AUDIT_EVENT_ID_CONFLICT",
        "The event ID already exists with different content.",
        normalized.eventId
      );
    }
    return receipt("already_committed", existing);
  }

  async readByEventId(eventId: string): Promise<AuditRecord | null> {
    this.#assertOpen();
    if (typeof eventId !== "string" || eventId.trim() === "") {
      throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "eventId must be a non-empty string.");
    }
    try {
      const row = await this.#find(eventId);
      return row ? toRecord(row) : null;
    } catch (error) {
      if (error instanceof AuditPersistenceError) throw error;
      throw new AuditPersistenceError(
        "AUDIT_STORAGE_UNAVAILABLE",
        "Unable to read the PostgreSQL Audit event.",
        eventId,
        { cause: error }
      );
    }
  }

  async close(): Promise<void> {
    // The host owns the shared pool; Core closes this logical adapter before
    // the pool lifecycle module closes the underlying PostgreSQL connection.
    this.#closed = true;
  }

  async #reconcileAfterWriteError(
    event: AuditEvent,
    payloadJson: string,
    originalError: unknown
  ): Promise<AuditAppendReceipt> {
    let existing: AuditRow | undefined;
    try {
      existing = await this.#find(event.eventId);
    } catch (reconcileError) {
      throw new AuditPersistenceError(
        "AUDIT_COMMIT_UNKNOWN",
        "The Audit write failed and PostgreSQL read-back reconciliation was unavailable.",
        event.eventId,
        { cause: reconcileError }
      );
    }
    if (existing && sameEvent(existing, event, payloadJson)) {
      return receipt("already_committed", existing);
    }
    if (existing) {
      throw new AuditPersistenceError(
        "AUDIT_EVENT_ID_CONFLICT",
        "Commit reconciliation found different content for the event ID.",
        event.eventId,
        { cause: originalError }
      );
    }
    // A successful read-back that currently finds no row does not prove that
    // a disconnected write transaction cannot still commit. Never replay the
    // protected Handler on this ambiguous outcome.
    throw new AuditPersistenceError(
      "AUDIT_COMMIT_UNKNOWN",
      "The PostgreSQL write outcome is unknown; reconcile using the same event ID before retrying.",
      event.eventId,
      { cause: originalError }
    );
  }

  async #find(eventId: string): Promise<AuditRow | undefined> {
    const result = await this.pool.query<AuditRow>(`
      SELECT sequence, event_id, schema_version, event_type, operation_id,
             operation_definition_id, occurred_at, recorded_at, payload
      FROM ${TABLE}
      WHERE event_id = $1
      LIMIT 1
    `, [eventId]);
    return result.rows[0];
  }

  #assertOpen(): void {
    if (this.#closed) {
      throw new AuditPersistenceError("AUDIT_STORAGE_UNAVAILABLE", "PostgreSQL Audit store is closed.");
    }
  }
}

function normalizeEvent(event: AuditEvent): AuditEvent {
  if (!event || typeof event !== "object") {
    throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "Audit event must be an object.");
  }
  const required = [event.eventId, event.operationId, event.operationDefinitionId];
  if (required.some(value => typeof value !== "string" || value.trim() === "" || value.length > 200)) {
    throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "Audit identifiers must be non-empty strings of at most 200 characters.");
  }
  if (!Number.isSafeInteger(event.schemaVersion) || event.schemaVersion < 1) {
    throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "schemaVersion must be a positive safe integer.");
  }
  if (!(AUDIT_EVENT_TYPES as readonly string[]).includes(event.eventType)) {
    throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "Audit event type is not allowlisted.", event.eventId);
  }
  if (typeof event.occurredAt !== "string" || !Number.isFinite(Date.parse(event.occurredAt))) {
    throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "occurredAt must be a valid timestamp.", event.eventId);
  }
  if (!event.payload || typeof event.payload !== "object" || Array.isArray(event.payload)) {
    throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "Audit payload must be a flat object.", event.eventId);
  }
  const entries = Object.entries(event.payload);
  if (entries.length > MAX_PAYLOAD_FIELDS) {
    throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "Audit payload contains too many fields.", event.eventId);
  }
  for (const [key, value] of entries) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) || !ALLOWED_PAYLOAD_FIELDS.includes(key) || SECRET_KEY.test(key)) {
      throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "Audit payload contains a prohibited field name.", event.eventId);
    }
    if (value !== null && !["string", "number", "boolean"].includes(typeof value)) {
      throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "Audit payload values must be primitive.", event.eventId);
    }
    if (typeof value === "string" && value.length > 1024) {
      throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "Audit payload string value is too long.", event.eventId);
    }
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "Audit payload numbers must be finite.", event.eventId);
    }
  }
  const normalizedPayload = Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
  if (Buffer.byteLength(JSON.stringify(normalizedPayload), "utf8") > MAX_PAYLOAD_BYTES) {
    throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "Audit payload exceeds the size limit.", event.eventId);
  }
  return Object.freeze({
    eventId: event.eventId,
    schemaVersion: event.schemaVersion,
    eventType: event.eventType,
    operationId: event.operationId,
    operationDefinitionId: event.operationDefinitionId,
    occurredAt: new Date(event.occurredAt).toISOString(),
    payload: Object.freeze(normalizedPayload)
  });
}

function stableJson(value: Readonly<Record<string, string | number | boolean | null>>): string {
  return JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
}

function sameEvent(row: AuditRow, event: AuditEvent, payloadJson: string): boolean {
  return row.event_id === event.eventId
    && row.schema_version === event.schemaVersion
    && row.event_type === event.eventType
    && row.operation_id === event.operationId
    && row.operation_definition_id === event.operationDefinitionId
    && row.occurred_at === event.occurredAt
    && stableJson(row.payload ?? {}) === payloadJson;
}

function toRecord(row: AuditRow): AuditRecord {
  const sequence = Number(row.sequence);
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new AuditPersistenceError("AUDIT_STORAGE_UNAVAILABLE", "PostgreSQL Audit sequence is outside the supported numeric range.", row.event_id);
  }
  const recordedAt = row.recorded_at instanceof Date ? row.recorded_at : new Date(row.recorded_at);
  if (!Number.isFinite(recordedAt.getTime())) {
    throw new AuditPersistenceError("AUDIT_STORAGE_UNAVAILABLE", "PostgreSQL returned an invalid Audit recording timestamp.", row.event_id);
  }
  return {
    eventId: row.event_id,
    schemaVersion: row.schema_version,
    eventType: row.event_type as AuditEvent["eventType"],
    operationId: row.operation_id,
    operationDefinitionId: row.operation_definition_id,
    occurredAt: row.occurred_at,
    recordedAt: recordedAt.toISOString(),
    payload: Object.freeze({ ...(row.payload ?? {}) }),
    sequence
  };
}

function receipt(status: AuditAppendReceipt["status"], row: AuditRow): AuditAppendReceipt {
  const record = toRecord(row);
  return {
    status,
    eventId: record.eventId,
    sequence: record.sequence,
    committedAt: record.recordedAt
  };
}
