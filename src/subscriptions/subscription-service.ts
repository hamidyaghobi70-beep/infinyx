/**
 * Subscription application service.
 *
 * Coordinates tenant-scoped reads, pure lifecycle transitions, optimistic
 * concurrency, and atomic audit persistence through the repository port.
 * No provider, HTTP, database, or financial side effect is performed here.
 */

import {
  transitionSubscription,
  type SubscriptionCommand,
  type SubscriptionRecord
} from "./subscription-lifecycle.js";
import {
  assertSubscriptionTenantScope,
  SubscriptionRepositoryBoundaryError,
  type SubscriptionActor,
  type SubscriptionAuditEvent,
  type SubscriptionUnitOfWork
} from "./subscription-repository.js";

export interface ApplySubscriptionCommandInput {
  readonly authenticatedTenantId: string;
  /** Store identity resolved from the authenticated membership context. */
  readonly authenticatedStoreId: string;
  readonly subscriptionId: string;
  readonly actor: SubscriptionActor;
  readonly correlationId: string;
  readonly auditEventId: string;
  readonly command: SubscriptionCommand;
}

export type ApplySubscriptionCommandResult =
  | { readonly status: "updated"; readonly record: SubscriptionRecord }
  | { readonly status: "not_found" }
  | { readonly status: "version_conflict" };

function requireIdentifier(value: string): void {
  if (value.trim().length === 0 || value.length > 256) {
    throw new SubscriptionRepositoryBoundaryError("Invalid subscription command metadata");
  }
}

export async function applySubscriptionCommand(
  unitOfWork: SubscriptionUnitOfWork,
  input: ApplySubscriptionCommandInput
): Promise<ApplySubscriptionCommandResult> {
  requireIdentifier(input.authenticatedTenantId);
  requireIdentifier(input.authenticatedStoreId);
  requireIdentifier(input.subscriptionId);
  requireIdentifier(input.actor.actorId);
  requireIdentifier(input.correlationId);
  requireIdentifier(input.auditEventId);

  const key = {
    tenantId: input.authenticatedTenantId,
    subscriptionId: input.subscriptionId
  };

  assertSubscriptionTenantScope(input.authenticatedTenantId, key);

  return unitOfWork.transaction(input.authenticatedTenantId, async (tx) => {
    const current = await tx.getById(key);

    if (current === null) {
      return { status: "not_found" } as const;
    }

    if (current.storeId !== input.authenticatedStoreId) {
      throw new SubscriptionRepositoryBoundaryError("Persisted subscription store mismatch");
    }

    if (current.version !== input.command.expectedVersion) {
      return { status: "version_conflict" } as const;
    }

    const nextRecord = transitionSubscription(current, input.command);
    const occurredAt = nextRecord.updatedAt;

    const auditEvent: SubscriptionAuditEvent = Object.freeze({
      eventId: input.auditEventId,
      tenantId: input.authenticatedTenantId,
      subscriptionId: input.subscriptionId,
      actor: Object.freeze({ ...input.actor }),
      action: input.command.type,
      previousVersion: current.version,
      resultingVersion: nextRecord.version,
      occurredAt,
      correlationId: input.correlationId
    });

    const write = await tx.compareAndSwapWithAudit({
      key,
      expectedVersion: current.version,
      nextRecord,
      auditEvent
    });

    if (write.status === "written") {
      return { status: "updated", record: write.record } as const;
    }

    return write;
  });
}
