/**
 * Tenant-scoped subscription persistence port.
 *
 * This is the persistence contract. The PostgreSQL adapter is implemented
 * separately but remains dormant until its proposed schema is approved,
 * migrated, and verified against the real RLS-enabled database role.
 */

import type {
  SubscriptionRecord,
  SubscriptionCommand
} from "./subscription-lifecycle.js";

export interface SubscriptionActor {
  readonly actorId: string;
  readonly actorType: "store_user" | "platform_operator" | "system";
}

export type SubscriptionAuditAction = SubscriptionCommand["type"] | "create_pending";

export interface SubscriptionAuditEvent {
  readonly eventId: string;
  readonly tenantId: string;
  readonly subscriptionId: string;
  readonly actor: SubscriptionActor;
  readonly action: SubscriptionAuditAction;
  readonly previousVersion: number;
  readonly resultingVersion: number;
  readonly occurredAt: string;
  readonly correlationId: string;
}

export interface SubscriptionAggregateKey {
  readonly tenantId: string;
  readonly subscriptionId: string;
}

export interface SubscriptionCreateInput {
  readonly record: SubscriptionRecord;
  readonly actor: SubscriptionActor;
  readonly correlationId: string;
  readonly occurredAt: string;
  readonly auditEvent: SubscriptionAuditEvent;
}

export type SubscriptionWriteResult =
  | { readonly status: "written"; readonly record: SubscriptionRecord }
  | { readonly status: "not_found" }
  | { readonly status: "version_conflict" };

export interface SubscriptionCompareAndSwapInput {
  readonly key: SubscriptionAggregateKey;
  readonly expectedVersion: number;
  readonly nextRecord: SubscriptionRecord;
  readonly auditEvent: SubscriptionAuditEvent;
}

export interface SubscriptionTransaction {
  /**
   * Reads only within tenantId. A caller-provided tenant ID must come from
   * the authenticated server principal, never from an untrusted request body.
   */
  getById(key: SubscriptionAggregateKey): Promise<SubscriptionRecord | null>;

  /**
   * Creates a pending subscription and its audit event atomically.
   * Must enforce tenant ownership and the approved active-subscription
   * cardinality rule once that product decision is finalized.
   */
  createPending(input: SubscriptionCreateInput): Promise<SubscriptionWriteResult>;

  /**
   * Compare-and-swap on tenantId + subscriptionId + expectedVersion.
   * Must update the aggregate and append the matching audit event in the
   * same transaction. A failed audit append must roll back the update.
   */
  compareAndSwapWithAudit(input: SubscriptionCompareAndSwapInput): Promise<SubscriptionWriteResult>;
}

export interface SubscriptionUnitOfWork {
  /**
   * Runs work in a single database transaction. The adapter owns isolation,
   * tenant context installation, commit, and rollback.
   */
  transaction<T>(tenantId: string, work: (tx: SubscriptionTransaction) => Promise<T>): Promise<T>;
}

export class SubscriptionRepositoryBoundaryError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "SubscriptionRepositoryBoundaryError";
  }
}

export function assertSubscriptionTenantScope(
  authenticatedTenantId: string,
  key: SubscriptionAggregateKey
): void {
  if (
    authenticatedTenantId.trim().length === 0 ||
    key.tenantId.trim().length === 0 ||
    authenticatedTenantId !== key.tenantId ||
    key.subscriptionId.trim().length === 0
  ) {
    throw new SubscriptionRepositoryBoundaryError("Subscription tenant scope mismatch");
  }
}
