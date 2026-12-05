import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";

interface TenantProfileRow {
  readonly id: string;
  readonly name: string;
}

const TENANT_ID_MAX_LENGTH = 256;

/**
 * Minimal tenant profile API. Mount only behind createAuthenticatedApiApp's
 * session-authentication middleware; the principal is never read from input.
 */
export function createTenantRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }

  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/tenant/profile", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }

    const tenantId = request.query.tenantId;
    if (typeof tenantId !== "string" || tenantId.trim().length === 0 ||
        tenantId.length > TENANT_ID_MAX_LENGTH ||
        /[\\u0000-\\u001f\\u007f-\\u009f]/u.test(tenantId)) {
      response.status(400).json({ error: "invalid_tenant_selector" });
      return;
    }

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        const rows = await transaction.query<TenantProfileRow>(
          "SELECT id, name FROM tenants WHERE id = $1",
          [tenantId]
        );
        return rows[0] ?? null;
      }
    }).then(profile => {
      if (!profile) {
        response.status(404).json({ error: "tenant_not_found" });
        return;
      }
      response.status(200).json({ tenant: profile });
    }).catch(error => {
      if (error instanceof TenantAuthorizationError) {
        // Do not disclose whether a different tenant exists.
        response.status(404).json({ error: "tenant_not_found" });
        return;
      }
      if (error instanceof TenantPersistenceError) {
        response.status(503).json({ error: "tenant_service_unavailable" });
        return;
      }
      response.status(500).json({ error: "internal_error" });
    });
  });

  return router;
}
