import { describe, expect, it, vi } from "vitest";
import {
  createSecurityAuditEvent,
  recordSecurityAuditEvent,
  SecurityAuditValidationError,
  SecurityAuditWriteError,
  type SecurityAuditEventInput
} from "../../src/security/security-audit.js";

const correlationId = "20000000-0000-4000-8000-000000000001";
const actorUserId = "10000000-0000-4000-8000-000000000001";

describe("security audit event contract", () => {
  it("creates an immutable event with only the closed schema", () => {
    const event = createSecurityAuditEvent({
      type: "authorization.denied",
      outcome: "denied",
      correlationId,
      actorUserId,
      tenantId: "tenant-a",
      resourceType: "invoice",
      resourceId: "invoice-1",
      reasonCode: "permission_missing",
      accessToken: "must-not-be-persisted"
    } as SecurityAuditEventInput & { accessToken: string }, () => new Date("2026-01-02T03:04:05.000Z"));
    expect(event).toMatchObject({
      type: "authorization.denied",
      outcome: "denied",
      correlationId,
      actorUserId,
      tenantId: "tenant-a",
      resourceType: "invoice",
      resourceId: "invoice-1",
      reasonCode: "permission_missing",
      occurredAt: "2026-01-02T03:04:05.000Z"
    });
    expect("accessToken" in event).toBe(false);
    expect(Object.isFrozen(event)).toBe(true);
  });

  it("rejects unknown event types, malformed identifiers and invalid fields", () => {
    expect(() => createSecurityAuditEvent({
      type: "authentication.succeeded",
      outcome: "succeeded",
      correlationId: "not-a-uuid"
    } as SecurityAuditEventInput)).toThrow(SecurityAuditValidationError);
    expect(() => createSecurityAuditEvent({
      type: "unknown.event",
      outcome: "succeeded",
      correlationId
    } as unknown as SecurityAuditEventInput)).toThrow(SecurityAuditValidationError);
    expect(() => createSecurityAuditEvent({
      type: "csrf.rejected",
      outcome: "denied",
      correlationId,
      tenantId: "bad\u0000tenant"
    })).toThrow(SecurityAuditValidationError);
    expect(() => createSecurityAuditEvent({
      type: "csrf.rejected",
      outcome: "denied",
      correlationId,
      reasonCode: "raw-token-value" as never
    })).toThrow(SecurityAuditValidationError);
  });

  it("persists through an explicit sink and returns the exact event", async () => {
    const append = vi.fn(async () => undefined);
    const event = await recordSecurityAuditEvent({ append }, {
      type: "session.created",
      outcome: "succeeded",
      correlationId,
      actorUserId
    });
    expect(append).toHaveBeenCalledWith(event, undefined);
  });

  it("sanitizes persistence failures and propagates them to the caller", async () => {
    const append = vi.fn(async () => { throw new Error("database password leaked"); });
    await expect(recordSecurityAuditEvent({ append }, {
      type: "session.revoked",
      outcome: "succeeded",
      correlationId,
      actorUserId
    })).rejects.toBeInstanceOf(SecurityAuditWriteError);
    await expect(recordSecurityAuditEvent({ append }, {
      type: "session.revoked",
      outcome: "succeeded",
      correlationId,
      actorUserId
    })).rejects.not.toThrow("database password");
  });
});
