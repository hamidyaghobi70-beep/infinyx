import { randomUUID } from "node:crypto";
import type { TenantTransaction } from "../persistence/tenant-transaction.js";

export const SECURITY_AUDIT_EVENT_TYPES = [
  "authentication.succeeded",
  "authentication.failed",
  "session.created",
  "session.revoked",
  "csrf.rejected",
  "authorization.denied",
  "tenant.access.denied",
  "membership.changed",
  "identity.linked",
  "identity.unlinked",
  "account.recovered",
  "privileged.action"
] as const;

export type SecurityAuditEventType = (typeof SECURITY_AUDIT_EVENT_TYPES)[number];
export type SecurityAuditOutcome = "succeeded" | "denied" | "failed";

export const SECURITY_AUDIT_REASON_CODES = [
  "invalid_identity",
  "unknown_identity",
  "expired_session",
  "revoked_session",
  "csrf_origin_mismatch",
  "csrf_token_invalid",
  "inactive_membership",
  "permission_missing",
  "cross_tenant_access",
  "account_inactive",
  "policy_rejected",
  "operation_failed",
  "merchant_suspended"
] as const;

export type SecurityAuditReasonCode = (typeof SECURITY_AUDIT_REASON_CODES)[number];

export interface SecurityAuditEventInput {
  readonly type: SecurityAuditEventType;
  readonly outcome: SecurityAuditOutcome;
  readonly correlationId: string;
  readonly actorUserId?: string;
  readonly tenantId?: string;
  readonly resourceType?: string;
  readonly resourceId?: string;
  readonly reasonCode?: SecurityAuditReasonCode;
  readonly occurredAt?: Date;
}

export interface SecurityAuditEvent {
  readonly eventId: string;
  readonly type: SecurityAuditEventType;
  readonly outcome: SecurityAuditOutcome;
  readonly correlationId: string;
  readonly actorUserId: string | null;
  readonly tenantId: string | null;
  readonly resourceType: string | null;
  readonly resourceId: string | null;
  readonly reasonCode: SecurityAuditReasonCode | null;
  readonly occurredAt: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const EVENT_TYPES = new Set<string>(SECURITY_AUDIT_EVENT_TYPES);
const REASON_CODES = new Set<string>(SECURITY_AUDIT_REASON_CODES);

export class SecurityAuditValidationError extends Error {
  constructor() {
    super("Security audit event is invalid.");
    this.name = "SecurityAuditValidationError";
  }
}

export class SecurityAuditWriteError extends Error {
  constructor() {
    super("Security audit persistence failed.");
    this.name = "SecurityAuditWriteError";
  }
}

export interface SecurityAuditSink {
  append(event: SecurityAuditEvent, transaction?: TenantTransaction): Promise<void>;
}

/**
 * Builds a closed, secret-free audit record. Unknown input properties are
 * intentionally discarded; arbitrary metadata and raw provider errors are
 * never accepted into the persisted event shape.
 */
export function createSecurityAuditEvent(
  input: SecurityAuditEventInput,
  now: () => Date = () => new Date()
): SecurityAuditEvent {
  if (!input || typeof input !== "object" ||
      !EVENT_TYPES.has(input.type) ||
      !["succeeded", "denied", "failed"].includes(input.outcome) ||
      !isUuid(input.correlationId)) {
    throw new SecurityAuditValidationError();
  }

  const actorUserId = input.actorUserId;
  const tenantId = input.tenantId;
  const resourceType = input.resourceType;
  const resourceId = input.resourceId;
  const reasonCode = input.reasonCode;
  const occurredAt = input.occurredAt ?? now();

  if ((actorUserId !== undefined && !isUuid(actorUserId)) ||
      (tenantId !== undefined && !validBoundedText(tenantId, 256)) ||
      (resourceType !== undefined && !/^[a-z][a-z0-9._-]{0,63}$/u.test(resourceType)) ||
      (resourceId !== undefined && !validBoundedText(resourceId, 256)) ||
      (reasonCode !== undefined && !REASON_CODES.has(reasonCode)) ||
      !(occurredAt instanceof Date) || !Number.isFinite(occurredAt.getTime())) {
    throw new SecurityAuditValidationError();
  }

  return Object.freeze({
    eventId: randomUUID(),
    type: input.type,
    outcome: input.outcome,
    correlationId: input.correlationId,
    actorUserId: actorUserId ?? null,
    tenantId: tenantId ?? null,
    resourceType: resourceType ?? null,
    resourceId: resourceId ?? null,
    reasonCode: reasonCode ?? null,
    occurredAt: occurredAt.toISOString()
  });
}

/** Persistence errors are sanitized and propagate so callers can fail closed. */
export async function recordSecurityAuditEvent(
  sink: SecurityAuditSink,
  input: SecurityAuditEventInput,
  transaction?: TenantTransaction
): Promise<SecurityAuditEvent> {
  const event = createSecurityAuditEvent(input);
  try {
    await sink.append(event, transaction);
    return event;
  } catch {
    throw new SecurityAuditWriteError();
  }
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function validBoundedText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.trim().length > 0 &&
    value.length <= maximum && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}
