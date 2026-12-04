import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  AUDIT_EVENT_TYPES,
  AuditPersistenceError,
  type AuditAppendReceipt,
  type AuditEvent,
  type AuditPersistencePort,
  type AuditRecord
} from "./audit-persistence.js";

interface AuditRow {
  readonly sequence: number;
  readonly event_id: string;
  readonly schema_version: number;
  readonly event_type: string;
  readonly operation_id: string;
  readonly operation_definition_id: string;
  readonly occurred_at: string;
  readonly recorded_at: string;
  readonly payload_json: string;
}

const openPaths = new Set<string>();
const MAX_PAYLOAD_BYTES = 16 * 1024;
const MAX_PAYLOAD_FIELDS = 32;
// No optional payload keys have been approved for Private Alpha yet.
// Keep the envelope-only contract until a reviewed per-event allowlist exists.
const ALLOWED_PAYLOAD_FIELDS: readonly string[] = [];
const SECRET_KEY = /(authorization|cookie|password|passwd|secret|token|credential|api.?key|private.?key|request.?body|response.?body)/i;

/**
 * File-backed, append-only SQLite Audit store for one owning Node process.
 * It is intentionally separate from SQLiteVersionedMemoryStore.
 *
 * Records are plaintext. This adapter does not provide encryption, tamper
 * resistance, retention, backup, access control, or multi-process operation.
 */
export class SQLiteAuditPersistence implements AuditPersistencePort {
  readonly #db: DatabaseSync;
  readonly #path: string;
  readonly #ownerPid: number;
  #closed = false;

  constructor(databasePath: string) {
    if (typeof databasePath !== "string" || databasePath.trim() === "" || databasePath === ":memory:" || !isAbsolute(databasePath)) {
      throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "An absolute persistent SQLite file path is required.");
    }
    const path = resolve(databasePath);
    if (openPaths.has(path)) {
      throw new AuditPersistenceError("AUDIT_STORAGE_UNAVAILABLE", "This Audit database is already open in this process.");
    }

    let database: DatabaseSync | undefined;
    try {
      mkdirSync(dirname(path), { recursive: true });
      openPaths.add(path);
      database = new DatabaseSync(path);
      database.exec("PRAGMA journal_mode = DELETE;");
      database.exec("PRAGMA synchronous = FULL;");
      database.exec("PRAGMA locking_mode = EXCLUSIVE;");
      database.exec("PRAGMA busy_timeout = 5000;");
      database.exec(`
        CREATE TABLE IF NOT EXISTS audit_events (
          sequence INTEGER PRIMARY KEY AUTOINCREMENT,
          event_id TEXT NOT NULL UNIQUE,
          schema_version INTEGER NOT NULL CHECK (schema_version > 0),
          event_type TEXT NOT NULL CHECK (event_type IN (
            'protected-operation.intent',
            'protected-operation.outcome',
            'protected-operation.cancellation'
          )),
          operation_id TEXT NOT NULL,
          operation_definition_id TEXT NOT NULL,
          occurred_at TEXT NOT NULL,
          recorded_at TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );
      `);
      this.#db = database;
      this.#path = path;
      this.#ownerPid = process.pid;
    } catch (error) {
      try { database?.close(); } catch { /* preserve open failure */ }
      openPaths.delete(path);
      throw new AuditPersistenceError(
        "AUDIT_STORAGE_UNAVAILABLE",
        "Unable to open or initialize the SQLite Audit database.",
        undefined,
        { cause: error }
      );
    }
  }

  async append(event: AuditEvent): Promise<AuditAppendReceipt> {
    this.#assertOpen();
    const normalized = normalizeEvent(event);
    const payloadJson = stableJson(normalized.payload);
    const recordedAt = new Date().toISOString();
    let commitStarted = false;

    try {
      this.#db.exec("BEGIN IMMEDIATE;");
      const existing = this.#find(normalized.eventId);
      if (existing) {
        this.#db.exec("ROLLBACK;");
        if (!sameEvent(existing, normalized, payloadJson)) {
          throw new AuditPersistenceError(
            "AUDIT_EVENT_ID_CONFLICT",
            "The event ID already exists with different content.",
            normalized.eventId
          );
        }
        return {
          status: "already_committed",
          eventId: normalized.eventId,
          sequence: existing.sequence,
          committedAt: existing.recorded_at
        };
      }

      this.#db.prepare(`
        INSERT INTO audit_events (
          event_id, schema_version, event_type, operation_id,
          operation_definition_id, occurred_at, recorded_at, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        normalized.eventId,
        normalized.schemaVersion,
        normalized.eventType,
        normalized.operationId,
        normalized.operationDefinitionId,
        normalized.occurredAt,
        recordedAt,
        payloadJson
      );

      commitStarted = true;
      this.#db.exec("COMMIT;");
      const committed = this.#find(normalized.eventId);
      if (!committed || !sameEvent(committed, normalized, payloadJson)) {
        throw new AuditPersistenceError(
          "AUDIT_COMMIT_UNKNOWN",
          "SQLite returned from COMMIT but read-back verification did not confirm the event.",
          normalized.eventId
        );
      }
      return {
        status: "committed",
        eventId: normalized.eventId,
        sequence: committed.sequence,
        committedAt: committed.recorded_at
      };
    } catch (error) {
      try { this.#db.exec("ROLLBACK;"); } catch { /* transaction may already be closed */ }
      if (error instanceof AuditPersistenceError && error.code !== "AUDIT_COMMIT_UNKNOWN") throw error;

      if (commitStarted) {
        try {
          const reconciled = this.#find(normalized.eventId);
          if (reconciled && sameEvent(reconciled, normalized, payloadJson)) {
            return {
              status: "already_committed",
              eventId: normalized.eventId,
              sequence: reconciled.sequence,
              committedAt: reconciled.recorded_at
            };
          }
          if (reconciled) {
            throw new AuditPersistenceError(
              "AUDIT_EVENT_ID_CONFLICT",
              "Commit reconciliation found different content for the event ID.",
              normalized.eventId,
              { cause: error }
            );
          }
        } catch (reconcileError) {
          if (reconcileError instanceof AuditPersistenceError) throw reconcileError;
          throw new AuditPersistenceError(
            "AUDIT_COMMIT_UNKNOWN",
            "The commit result is unknown and read-back reconciliation failed.",
            normalized.eventId,
            { cause: reconcileError }
          );
        }
        throw new AuditPersistenceError(
          "AUDIT_COMMIT_UNKNOWN",
          "The commit result is unknown; reconcile using the same event ID before retrying.",
          normalized.eventId,
          { cause: error }
        );
      }

      throw new AuditPersistenceError(
        "AUDIT_STORAGE_UNAVAILABLE",
        "SQLite could not append the Audit event.",
        normalized.eventId,
        { cause: error }
      );
    }
  }

  async readByEventId(eventId: string): Promise<AuditRecord | null> {
    this.#assertOpen();
    if (typeof eventId !== "string" || eventId.trim() === "") {
      throw new AuditPersistenceError("AUDIT_VALIDATION_FAILED", "eventId must be a non-empty string.");
    }
    try {
      const row = this.#find(eventId);
      return row ? toRecord(row) : null;
    } catch (error) {
      if (error instanceof AuditPersistenceError) throw error;
      throw new AuditPersistenceError(
        "AUDIT_STORAGE_UNAVAILABLE",
        "Unable to read the Audit event.",
        eventId,
        { cause: error }
      );
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#assertOwner();
    try {
      this.#db.close();
      this.#closed = true;
      openPaths.delete(this.#path);
    } catch (error) {
      throw new AuditPersistenceError(
        "AUDIT_STORAGE_UNAVAILABLE",
        "Unable to close the SQLite Audit database cleanly.",
        undefined,
        { cause: error }
      );
    }
  }

  #find(eventId: string): AuditRow | undefined {
    return this.#db.prepare(`
      SELECT sequence, event_id, schema_version, event_type, operation_id,
             operation_definition_id, occurred_at, recorded_at, payload_json
      FROM audit_events WHERE event_id = ?
    `).get(eventId) as AuditRow | undefined;
  }

  #assertOwner(): void {
    if (process.pid !== this.#ownerPid) {
      throw new AuditPersistenceError("AUDIT_STORAGE_UNAVAILABLE", "Audit database connection belongs to another process.");
    }
  }

  #assertOpen(): void {
    this.#assertOwner();
    if (this.#closed) {
      throw new AuditPersistenceError("AUDIT_STORAGE_UNAVAILABLE", "SQLite Audit store is closed.");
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
    && row.payload_json === payloadJson;
}

function toRecord(row: AuditRow): AuditRecord {
  return {
    sequence: row.sequence,
    eventId: row.event_id,
    schemaVersion: row.schema_version,
    eventType: row.event_type as AuditEvent["eventType"],
    operationId: row.operation_id,
    operationDefinitionId: row.operation_definition_id,
    occurredAt: row.occurred_at,
    recordedAt: row.recorded_at,
    payload: JSON.parse(row.payload_json) as Readonly<Record<string, string | number | boolean | null>>
  };
}
