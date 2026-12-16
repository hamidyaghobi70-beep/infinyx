import { randomUUID } from "node:crypto";
import { isAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import type { IntelligenceAuthorizationPort, IntelligenceAuthorizationRequest } from "../core/intelligence-core.js";
import { runAuthorizedTenantOperation } from "./authorized-tenant-operation.js";
import type { TenantSqlPool } from "../persistence/tenant-transaction.js";
import type { SecurityAuditSink } from "./security-audit.js";
import type { TenantPermission } from "./tenant-authorization.js";

export interface RinovyxIntelligenceTenantAuthorizationOptions {
  readonly pool: TenantSqlPool;
  readonly auditSink: SecurityAuditSink;
  /** Explicit host-owned capability mapping; unmapped capabilities are denied. */
  readonly permissionForCapability: (
    agentId: string,
    capability: string
  ) => TenantPermission | null;
  readonly createCorrelationId?: () => string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/**
 * Production tenant authorization adapter for IntelligenceCore.
 * It accepts only the private verified-principal object, then delegates membership,
 * role permissions, RLS transaction setup, suspension checks, and denial auditing
 * to the existing tenant authorization boundary. Unknown capabilities fail closed.
 */
export function createRinovyxIntelligenceTenantAuthorizationPort(
  options: RinovyxIntelligenceTenantAuthorizationOptions
): IntelligenceAuthorizationPort {
  if (!options?.pool || typeof options.pool.connect !== "function" ||
      !options.auditSink || typeof options.auditSink.append !== "function" ||
      typeof options.permissionForCapability !== "function") {
    throw new TypeError("A tenant pool, audit sink, and explicit capability policy are required.");
  }
  const createCorrelationId = options.createCorrelationId ?? randomUUID;

  return Object.freeze({
    authorize: async (request: IntelligenceAuthorizationRequest) => {
      const principal = request.principal;
      if (!principal || !isAuthenticatedPrincipal(principal) ||
          principal.userId !== request.principalId ||
          !UUID.test(request.tenantId) ||
          request.signal.aborted) {
        return false;
      }
      let permission: TenantPermission | null;
      try {
        permission = options.permissionForCapability(request.agentId, request.capability);
      } catch {
        return false;
      }
      if (!permission) return false;

      try {
        await runAuthorizedTenantOperation({
          pool: options.pool,
          principal,
          tenantId: request.tenantId,
          resourceTenantId: request.tenantId,
          permission,
          audit: {
            sink: options.auditSink,
            correlationId: createCorrelationId()
          },
          execute: async () => true
        });
        return !request.signal.aborted;
      } catch {
        return false;
      }
    }
  });
}
