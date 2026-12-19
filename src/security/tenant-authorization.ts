import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  getTenantMembership,
  TenantAuthorizationError,
  type TenantRole
} from "../persistence/tenant-membership.js";
import { getTenantTransactionContext, type TenantTransaction } from "../persistence/tenant-transaction.js";
import {
  recordSecurityAuditEvent,
  type SecurityAuditSink
} from "./security-audit.js";


/**
 * Operation-level permissions. These names are stable application contracts;
 * domain modules must request the narrow action they are about to perform.
 */
export const TENANT_PERMISSIONS = [
  "tenant.read",
  "tenant.settings.manage",
  "tenant.members.read",
  "tenant.members.manage",
  "customer.read",
  "customer.create",
  "customer.update",
  "customer.delete",
  "customer.followup.manage",
  "product.read",
  "product.create",
  "product.update",
  "product.delete",
  "order.read",
  "order.buyer_contact.read",
  "order.shipping_details.read",
  "order.create",
  "order.update",
  "order.cancel",
  "order.payment.receipt.record",
  "marketing.read",
  "marketing.manage",
  "sales.reply.suggest",
  "commission.read",
  "commission.manage",
  "commission.dispute.submit",
  "commission.dispute.review",
  "commission.adjustment.propose",
  "report.read",
  "security.audit.read",
  "integration.manage"
] as const;

export type TenantPermission = (typeof TENANT_PERMISSIONS)[number];

const READ_PERMISSIONS: readonly TenantPermission[] = [
  "tenant.read",
  "tenant.members.read",
  "customer.read",
  "product.read",
  "order.read",
  "marketing.read",
  "commission.read",
  "report.read"
];

const OWNER_PERMISSIONS: readonly TenantPermission[] = [
  ...TENANT_PERMISSIONS
];

const ADMIN_PERMISSIONS: readonly TenantPermission[] = [
  ...TENANT_PERMISSIONS.filter(permission =>
    permission !== "security.audit.read" &&
    // Every financial mutation is owner-only; non-owner roles may read only.
    (!permission.startsWith("commission.") || permission === "commission.read") &&
    permission !== "integration.manage" &&
    permission !== "order.payment.receipt.record"
  )
];

const MANAGER_PERMISSIONS: readonly TenantPermission[] = [
  ...READ_PERMISSIONS,
  "customer.create",
  "customer.update",
  "product.create",
  "product.update",
  "order.create",
  "order.update",
  "order.cancel",
  "order.buyer_contact.read",
  "order.shipping_details.read",
  "marketing.manage",
  "sales.reply.suggest",
  "commission.read",
  "report.read"
];

const EDITOR_PERMISSIONS: readonly TenantPermission[] = [
  ...READ_PERMISSIONS,
  "customer.create",
  "customer.update",
  "product.create",
  "product.update",
  "order.create",
  "order.update",
  "marketing.manage",
  "customer.followup.manage"
];

const VIEWER_PERMISSIONS: readonly TenantPermission[] = READ_PERMISSIONS;

const ROLE_PERMISSIONS: Readonly<Record<TenantRole, readonly TenantPermission[]>> = {
  owner: OWNER_PERMISSIONS,
  admin: ADMIN_PERMISSIONS,
  manager: MANAGER_PERMISSIONS,
  editor: EDITOR_PERMISSIONS,
  viewer: VIEWER_PERMISSIONS
};

const PERMISSION_SET = new Set<string>(TENANT_PERMISSIONS);

export interface TenantUiCapabilities {
  readonly canManageStoreSettings: boolean;
  readonly canReadMembers: boolean;
  readonly canManageMembers: boolean;
  readonly canReadCustomers: boolean;
  readonly canCreateCustomers: boolean;
  readonly canUpdateCustomers: boolean;
  readonly canReadProducts: boolean;
  readonly canCreateProducts: boolean;
  readonly canUpdateProducts: boolean;
  readonly canReadOrders: boolean;
  readonly canCreateOrders: boolean;
  readonly canUpdateOrders: boolean;
  readonly canCancelOrders: boolean;
  readonly canReadBuyerContact: boolean;
  readonly canReadBuyerShippingDetails: boolean;
  readonly canManageFollowUps: boolean;
  readonly canReadMarketing: boolean;
  readonly canManageMarketing: boolean;
  readonly canSuggestSalesReplies: boolean;
  readonly canReadCommissions: boolean;
  readonly canManageCommissions: boolean;
  readonly canRecordOrderPaymentReceipt: boolean;
  readonly canReadReports: boolean;
}

/**
 * Safe capability projection for seller UI affordances. Each API operation
 * still performs its own transaction-scoped authorization check.
 */
export function getTenantUiCapabilities(role: TenantRole): Readonly<TenantUiCapabilities> {
  const allows = (permission: TenantPermission): boolean => evaluateTenantPermission(role, permission);
  return Object.freeze({
    canManageStoreSettings: allows("tenant.settings.manage"),
    canReadMembers: allows("tenant.members.read"),
    canManageMembers: allows("tenant.members.manage"),
    canReadCustomers: allows("customer.read"),
    canCreateCustomers: allows("customer.create"),
    canUpdateCustomers: allows("customer.update"),
    canReadProducts: allows("product.read"),
    canCreateProducts: allows("product.create"),
    canUpdateProducts: allows("product.update"),
    canReadOrders: allows("order.read"),
    canCreateOrders: allows("order.create"),
    canUpdateOrders: allows("order.update"),
    canCancelOrders: allows("order.cancel"),
    canReadBuyerContact: allows("order.buyer_contact.read"),
    canReadBuyerShippingDetails: allows("order.shipping_details.read"),
    canManageFollowUps: allows("customer.followup.manage"),
    canReadMarketing: allows("marketing.read"),
    canManageMarketing: allows("marketing.manage"),
    canSuggestSalesReplies: allows("sales.reply.suggest"),
    canReadCommissions: allows("commission.read"),
    canManageCommissions: allows("commission.manage"),
    canRecordOrderPaymentReceipt: allows("order.payment.receipt.record"),
    canReadReports: allows("report.read")
  });
}

/** Pure, default-deny role-to-permission policy. Unknown actions are denied. */
export function evaluateTenantPermission(role: TenantRole, permission: string): boolean {
  if (!PERMISSION_SET.has(permission)) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission as TenantPermission) ?? false;
}

export type TenantAuthorizationDecision =
  | { readonly allowed: true; readonly permission: TenantPermission; readonly tenantId: string }
  | {
      readonly allowed: false;
      readonly permission: string;
      readonly reason: "inactive_membership" | "cross_tenant_access" | "permission_missing" | "unknown_permission";
    };

/**
 * Resolves membership inside the already-authorized tenant transaction.
 * A caller-supplied tenant ID is only a resource selector, never proof of access.
 */
export async function authorizeTenantPermission(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  permission: string,
  resourceTenantId: string
): Promise<TenantAuthorizationDecision> {
  if (!PERMISSION_SET.has(permission)) {
    return { allowed: false, permission, reason: "unknown_permission" };
  }

  const membership = await getTenantMembership(transaction, principal);
  if (!membership) {
    return { allowed: false, permission, reason: "inactive_membership" };
  }
  if (membership.tenantId !== resourceTenantId) {
    return { allowed: false, permission, reason: "cross_tenant_access" };
  }
  if (!evaluateTenantPermission(membership.role, permission)) {
    return { allowed: false, permission, reason: "permission_missing" };
  }

  return {
    allowed: true,
    permission: permission as TenantPermission,
    tenantId: membership.tenantId
  };
}

/** Throwing guard for domain services; denial is the only fallback. */
export async function requireTenantPermission(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  permission: TenantPermission,
  resourceTenantId: string
): Promise<void> {
  const decision = await authorizeTenantPermission(
    transaction, principal, permission, resourceTenantId
  );
  if (!decision.allowed) throw new TenantAuthorizationError();
}


export interface TenantAuthorizationAuditContext {
  readonly sink: SecurityAuditSink;
  readonly correlationId: string;
}

/**
 * Audited default-deny guard for protected domain operations.
 * A denied decision is persisted in the same tenant transaction before the
 * operation is rejected. If audit persistence fails, the operation still fails.
 */
export async function auditTenantPermissionDecision(
  transaction: TenantTransaction,
  principal: AuthenticatedPrincipal,
  permission: TenantPermission,
  resourceTenantId: string,
  audit: TenantAuthorizationAuditContext
): Promise<TenantAuthorizationDecision> {
  const decision = await authorizeTenantPermission(
    transaction, principal, permission, resourceTenantId
  );
  if (decision.allowed) return decision;

  const context = getTenantTransactionContext(transaction, principal);
  const reasonCode = decision.reason === "unknown_permission"
    ? "policy_rejected"
    : decision.reason;

  // Do not throw here: the caller must let this transaction commit so the
  // denial event is durable, then reject the operation after commit.
  await recordSecurityAuditEvent(audit.sink, {
    type: "authorization.denied",
    outcome: "denied",
    correlationId: audit.correlationId,
    actorUserId: principal.userId,
    tenantId: context.tenantId,
    resourceType: "authorization",
    resourceId: permission,
    reasonCode
  }, transaction);

  return decision;
}
