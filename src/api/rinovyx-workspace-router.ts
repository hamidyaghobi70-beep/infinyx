import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { getTenantUiCapabilities } from "../security/tenant-authorization.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { listActiveUserWorkspaces } from "../persistence/workspace-directory.js";
import { TenantPersistenceError } from "../persistence/tenant-transaction.js";

/** Mount only behind createAuthenticatedApiApp's session-auth middleware. */
export function createRinovyxWorkspaceRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const directoryPool = createTenantSqlPool(pool);

  router.get("/workspaces", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }

    void listActiveUserWorkspaces(directoryPool, principal).then(workspaces => {
      response.status(200).json({
        workspaces: workspaces.map(workspace => ({
          tenantId: workspace.tenantId,
          membershipId: workspace.membershipId,
          role: workspace.role,
          name: workspace.name,
          capabilities: getTenantUiCapabilities(workspace.role)
        }))
      });
    }).catch(error => {
      if (error instanceof TenantPersistenceError) {
        response.status(503).json({ error: "workspace_service_unavailable" });
        return;
      }
      response.status(500).json({ error: "internal_error" });
    });
  });

  return router;
}
