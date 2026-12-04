export const AUDIT_EVENT_TYPES = [
  "protected-operation.intent",
  "protected-operation.outcome",
  "protected-operation.cancellation"
] as const;

export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];
export type AuditPayloadValue = string | number | boolean | null;

export interface AuditEvent {
  readonly eventId: string;
  readonly schemaVersion: number;
  readonly eventType: AuditEventType;
  readonly operationId: string;
  readonly operationDefinitionId: string;
  readonly occurredAt: string;
  readonly payload: Readonly<Record<string, AuditPayloadValue>>;
}

export interface AuditRecord extends AuditEvent {
  readonly sequence: number;
  readonly recordedAt: string;
}

export interface AuditAppendReceipt {
  readonly status: "committed" | "already_committed";
  readonly eventId: string;
  readonly sequence: number;
  readonly committedAt: string;
}

export type AuditPersistenceErrorCode =
  | "AUDIT_VALIDATION_FAILED"
  | "AUDIT_STORAGE_UNAVAILABLE"
  | "AUDIT_EVENT_ID_CONFLICT"
  | "AUDIT_COMMIT_UNKNOWN";

export class AuditPersistenceError extends Error {
  readonly code: AuditPersistenceErrorCode;
  readonly eventId?: string;

  constructor(code: AuditPersistenceErrorCode, message: string, eventId?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AuditPersistenceError";
    this.code = code;
    if (eventId !== undefined) this.eventId = eventId;
  }
}

/**
 * Append-only persistence boundary for protected-operation audit records.
 * Implementations must not expose update/delete operations or raw database handles.
 */
export interface AuditPersistencePort {
  append(event: AuditEvent): Promise<AuditAppendReceipt>;
  readByEventId(eventId: string): Promise<AuditRecord | null>;
  close(): Promise<void>;
}
