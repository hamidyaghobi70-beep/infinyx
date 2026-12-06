import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  getTenantTransactionContext,
  TenantAuthorizationError,
  type TenantTransaction
} from "./tenant-transaction.js";

export { TenantAuthorizationError } from "./tenant-transaction.js";

export const TENANT_ROLES = ["owner", "admin", "manager", "editor", "viewer"] as const;
export type TenantRole = (typeof TENANT_ROLES)[number];

export interface TenantMembership {
  readonly membershipId: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly generation: number;
  readonly role: TenantRole;
  readonly status: "active";
  readonly version: string;
}

function isTenantRole(value: unknown): value is TenantRole {
  return typeof value === "string" && (TENANT_ROLES as readonly string[]).includes(value);
}

/**
 * Returns the exact membership row locked and verified when the tenant
 * transaction was opened. Do not re-query "latest active membership" here:
 * a concurrent generation insert could otherwise change the role snapshot
 * within the same transaction.
 */
export async function getTenantMembership(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal
): Promise<TenantMembership | null> {
  const context = getTenantTransactionContext(transaction, principal);
  if (!isTenantRole(context.role) ||
      !Number.isSafeInteger(context.generation) || context.generation < 1 ||
      !context.membershipId || !context.membershipVersion) {
    return null;
  }
  return Object.freeze({
    membershipId: context.membershipId,
    tenantId: context.tenantId,
    userId: context.userId,
    generation: context.generation,
    role: context.role,
    status: "active",
    version: context.membershipVersion
  });
}

export async function requireTenantRole(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  allowedRoles: readonly TenantRole[]
): Promise<TenantMembership> {
  const membership = await getTenantMembership(transaction, principal);
  if (!membership || !allowedRoles.includes(membership.role)) {
    throw new TenantAuthorizationError();
  }
  return membership;
}
