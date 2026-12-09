import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { recordSecurityAuditEvent } from "./security-audit.js";
import { MerchantSuspendedError } from "../persistence/tenant-transaction.js";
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

const SUSPENSION_BLOCKED_PERMISSIONS = new Set<TenantPermission>([
  "customer.create", "customer.update", "customer.delete", "customer.followup.manage",
  "product.create", "product.update", "product.delete",
  "order.create", "order.update", "order.cancel",
  "marketing.manage", "sales.reply.suggest"
]);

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
      if (!decision.allowed) return { allowed: false as const, reason: "unauthorized" as const };

      if (SUSPENSION_BLOCKED_PERMISSIONS.has(input.permission)) {
        // Serialize commercial writes with suspension start/reactivation. This
        // closes the race where a write could pass its check while suspension
        // is being created in another transaction.
        await transaction.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          ["rinovyx-service:" + input.tenantId]
        );
        const activeSuspension = await transaction.query<{ suspension_id: string }>(
          `SELECT suspension_id::text AS suspension_id
             FROM rinovyx_merchant_service_suspensions
            WHERE tenant_id = $1 AND lifted_at IS NULL
            LIMIT 1
            FOR SHARE`,
          [input.tenantId]
        );
        if (activeSuspension[0]) {
          await recordSecurityAuditEvent(input.audit.sink, {
            type: "tenant.access.denied",
            outcome: "denied",
            correlationId: input.audit.correlationId,
            actorUserId: input.principal.userId,
            tenantId: input.resourceTenantId,
            resourceType: "rinovyx.merchant_suspension",
            resourceId: activeSuspension[0].suspension_id,
            reasonCode: "merchant_suspended"
          }, transaction);
          return { allowed: false as const, reason: "merchant_suspended" as const };
        }
      }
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

  if (!outcome.allowed) {
    if (outcome.reason === "merchant_suspended") throw new MerchantSuspendedError();
    throw new TenantAuthorizationError();
  }
  return outcome.value;
}
