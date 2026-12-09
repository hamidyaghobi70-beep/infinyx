/**
 * Tenant-scoped application boundary for subscription refund decisions.
 *
 * State changes and their audit records are committed through one CAS port.
 * This service does not contact payment providers or move funds.
 */
import {
  transitionSubscriptionRefund,
  type SubscriptionRefundCommand,
  type SubscriptionRefundRequest
} from "./subscription-refund-workflow.js";
import {
  SubscriptionRefundRepositoryBoundaryError,
  type SubscriptionRefundAuditEvent,
  type SubscriptionRefundTransaction,
  type SubscriptionRefundUnitOfWork
} from "./subscription-refund-repository.js";
import type { SubscriptionActor } from "./subscription-repository.js";

export interface SubscriptionRefundAuthorizationPolicy {
  /** Must consult trusted server-side permissions; never infer access from request data. */
  /**
   * Authorization must use this tenant-scoped transaction when permission
   * state is persisted, so the decision and refund mutation share one
   * transaction boundary. Implementations must not trust request-supplied roles.
   */
  authorize(input: {
    readonly tenantId: string;
    readonly actor: SubscriptionActor;
    readonly action: SubscriptionRefundCommand["type"];
    readonly transaction: SubscriptionRefundTransaction;
  }): Promise<boolean>;
}

export interface ApplySubscriptionRefundCommandInput {
  readonly authenticatedTenantId: string;
  readonly refundRequestId: string;
  readonly actor: SubscriptionActor;
  readonly auditEventId: string;
  readonly correlationId: string;
  readonly command: SubscriptionRefundCommand;
}

export type ApplySubscriptionRefundCommandResult =
  | { readonly status: "updated"; readonly request: SubscriptionRefundRequest }
  | { readonly status: "not_found" }
  | { readonly status: "version_conflict" };

function requireIdentifier(value: string, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 256) {
    throw new SubscriptionRefundRepositoryBoundaryError(`Invalid refund command ${field}`);
  }
}

export async function applySubscriptionRefundCommand(
  unitOfWork: SubscriptionRefundUnitOfWork,
  authorization: SubscriptionRefundAuthorizationPolicy,
  input: ApplySubscriptionRefundCommandInput
) {
  requireIdentifier(input.authenticatedTenantId, "tenant");
  requireIdentifier(input.refundRequestId, "request ID");
  requireIdentifier(input.actor.actorId, "actor ID");
  requireIdentifier(input.auditEventId, "audit event ID");
  requireIdentifier(input.correlationId, "correlation ID");

  return unitOfWork.transaction(input.authenticatedTenantId, async tx => {
    const authorized = await authorization.authorize({
      tenantId: input.authenticatedTenantId,
      actor: input.actor,
      action: input.command.type,
      transaction: tx
    });
    if (!authorized) {
      throw new SubscriptionRefundRepositoryBoundaryError("Refund command is not authorized");
    }

    const current = await tx.getById({
      tenantId: input.authenticatedTenantId,
      refundRequestId: input.refundRequestId
    });
    if (current === null) return { status: "not_found" } as const;
    if (current.tenantId !== input.authenticatedTenantId) {
      throw new SubscriptionRefundRepositoryBoundaryError("Persisted refund tenant mismatch");
    }
    if (current.version !== input.command.expectedVersion) {
      return { status: "version_conflict" } as const;
    }

    const nextRequest = transitionSubscriptionRefund(current, input.command);
    const auditEvent: SubscriptionRefundAuditEvent = Object.freeze({
      eventId: input.auditEventId,
      tenantId: input.authenticatedTenantId,
      refundRequestId: input.refundRequestId,
      actor: Object.freeze({ ...input.actor }),
      action: input.command.type,
      previousVersion: current.version,
      resultingVersion: nextRequest.version,
      occurredAt: nextRequest.updatedAt,
      correlationId: input.correlationId
    });
    const written = await tx.compareAndSwapWithAudit({
      tenantId: input.authenticatedTenantId,
      refundRequestId: input.refundRequestId,
      expectedVersion: current.version,
      nextRequest,
      auditEvent
    });
    return written
      ? { status: "updated", request: nextRequest } as const
      : { status: "version_conflict" } as const;
  });
}
