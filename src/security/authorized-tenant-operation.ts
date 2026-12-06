import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { recordSecurityAuditEvent } from "./security-audit.js";
import {
  TenantAuthorizationError,
  withTenantTransaction,
  type TenantSqlPool,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import {
  auditTenantPermissionDecision,
  type TenantAuthorizationAuditContext,
  type TenantPermission
} from "./tenant-authorization.js";

export interface AuthorizedTenantOperationInput<Result> {
  readonly pool: TenantSqlPool;
  readonly principal: AuthenticatedPrincipal;
  /** Untrusted tenant selector; membership is verified inside the transaction. */
  readonly tenantId: string;
  /** Tenant that owns the target resource; must match the verified context. */
  readonly resourceTenantId: string;
  readonly permission: TenantPermission;
  readonly audit: TenantAuthorizationAuditContext;
  readonly execute: (transaction: TenantTransaction) => Promise<Result>;
}

/**
 * Application-layer entry point for tenant-owned operations.
 * It establishes transaction-scoped RLS, verifies membership, enforces the
 * operation permission, and persists denial audit. Denial is raised only
 * after the transaction commits, so the audit event is not rolled back.
 */
export async function runAuthorizedTenantOperation<Result>(
  input: AuthorizedTenantOperationInput<Result>
): Promise<Result> {
  const outcome = await withTenantTransaction(
    input.pool,
    input.principal,
    input.tenantId,
    async transaction => {
      const decision = await auditTenantPermissionDecision(
        transaction,
        input.principal,
        input.permission,
        input.resourceTenantId,
        input.audit
      );
      if (!decision.allowed) return { allowed: false as const };
      return {
        allowed: true as const,
        value: await input.execute(transaction)
      };
    },
    async () => {
      // Membership bootstrap denial has no trusted tenant context. Record a
      // global event only after the tenant-scoped transaction has rolled back;
      // never persist the untrusted tenant selector as an audit tenant ID.
      await recordSecurityAuditEvent(input.audit.sink, {
        type: "tenant.access.denied",
        outcome: "denied",
        correlationId: input.audit.correlationId,
        actorUserId: input.principal.userId,
        resourceType: "tenant.membership",
        reasonCode: "inactive_membership"
      });
    }
  );

  if (!outcome.allowed) throw new TenantAuthorizationError();
  return outcome.value;
}
