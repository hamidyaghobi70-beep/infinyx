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
  "platform.finance.access.manage",
  "platform.security.audit.read"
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
 * Resolve platform authority inside the caller's already-open PostgreSQL
 * transaction. Callers performing a mutation MUST keep this transaction open
 * through the protected write and its audit insert. This helper never consults
 * tenant membership, request claims, headers, or client-supplied role values.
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

  const result = await client.query<{ allowed: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM public.platform_staff_accounts staff
         JOIN public.platform_staff_role_assignments assignment
           ON assignment.user_id = staff.user_id
          AND assignment.revoked_at IS NULL
         JOIN public.platform_role_permissions role_permission
           ON role_permission.role_key = assignment.role_key
        WHERE staff.user_id = $1::uuid
          AND staff.status = 'active'
          AND role_permission.permission_key = $2
     ) AS allowed`,
    [principal.userId, permission]
  );

  if (result.rows[0]?.allowed === true) {
    return { allowed: true, permission: permission as PlatformPermission };
  }

  const staff = await client.query<{ active: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM public.platform_staff_accounts
        WHERE user_id = $1::uuid AND status = 'active'
     ) AS active`,
    [principal.userId]
  );
  return {
    allowed: false,
    permission,
    reason: staff.rows[0]?.active ? "permission_missing" : "staff_inactive"
  };
}

/** Small, side-effect-free helper for policy tests and startup assertions. */
export function isPlatformPermission(value: string): value is PlatformPermission {
  return PERMISSION_SET.has(value);
}
