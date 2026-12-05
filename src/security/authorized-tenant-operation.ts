import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  withTenantTransaction,
  type TenantSqlPool,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import {
  requireAuditedTenantPermission,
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
 * It establishes transaction-scoped RLS, verifies active membership,
 * enforces the operation permission, persists denial audit, then invokes work.
 * Domain code must not execute protected work outside this boundary.
 */
export async function runAuthorizedTenantOperation<Result>(
  input: AuthorizedTenantOperationInput<Result>
): Promise<Result> {
  return withTenantTransaction(
    input.pool,
    input.principal,
    input.tenantId,
    async transaction => {
      await requireAuditedTenantPermission(
        transaction,
        input.principal,
        input.permission,
        input.resourceTenantId,
        input.audit
      );
      return input.execute(transaction);
    }
  );
}
