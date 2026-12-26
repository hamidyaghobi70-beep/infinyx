import type { PoolClient } from "pg";
import {
  isAuthenticatedPrincipal,
  type AuthenticatedPrincipal
} from "../core/authenticated-principal.js";

export const PLATFORM_PERMISSIONS = [
  "platform.finance.settlement.read",
  "platform.finance.payment.read",
  "platform.finance.payment.verify",
  "platform.finance.payment.reject",
  "platform.finance.refund.complete",
  "platform.seller.identity.verify",
  "platform.access.manage",
  "platform.security.audit.read",
  "platform.customer.case.read",
  "platform.customer.review.moderate",
  "platform.purchase.notification.read"
] as const;

export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

export type PlatformAuthorizationDecision =
  | { readonly allowed: true; readonly permission: PlatformPermission }
  | {
      readonly allowed: false;
      readonly permission: string;
      readonly reason: "unauthenticated" | "staff_inactive" | "permission_missing" | "unknown_permission";
    };

const PERMISSION_SET = new Set<string>(PLATFORM_PERMISSIONS);

/**
 * Resolve platform authority through a narrowly scoped SECURITY DEFINER
 * database function. The application role receives EXECUTE, never direct
 * SELECT access to the platform staff directory or role assignments.
 * Call this inside the same transaction as the protected operation.
 */
export async function authorizePlatformPermission(
  client: Pick<PoolClient, "query">,
  principal: AuthenticatedPrincipal | null,
  permission: string
): Promise<PlatformAuthorizationDecision> {
  if (!isAuthenticatedPrincipal(principal)) {
    return { allowed: false, permission, reason: "unauthenticated" };
  }
  if (!PERMISSION_SET.has(permission)) {
    return { allowed: false, permission, reason: "unknown_permission" };
  }

  const result = await client.query<{ decision: string }>(
    "SELECT public.platform_check_permission($1::uuid, $2) AS decision",
    [principal.userId, permission]
  );
  const decision = result.rows[0]?.decision;
  if (decision === "allowed") {
    return { allowed: true, permission: permission as PlatformPermission };
  }
  return {
    allowed: false,
    permission,
    reason: decision === "staff_inactive" ? "staff_inactive" : "permission_missing"
  };
}

/** Side-effect-free helper for policy tests and startup assertions. */
export function isPlatformPermission(value: string): value is PlatformPermission {
  return PERMISSION_SET.has(value);
}
