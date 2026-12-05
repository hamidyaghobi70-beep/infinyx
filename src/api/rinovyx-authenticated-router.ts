import { Router } from "express";
import type { Pool } from "pg";
import { createRinovyxDashboardRouter } from "./rinovyx-dashboard-router.js";
import { createRinovyxWorkspaceRouter } from "./rinovyx-workspace-router.js";

/**
 * Compose only RINOVYX read endpoints for mounting at /api behind
 * createAuthenticatedApiApp's session and CSRF boundary.
 * The caller retains pool, listener, secrets and runtime lifecycle ownership.
 */
export function createRinovyxAuthenticatedApiRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  router.use(createRinovyxWorkspaceRouter(pool));
  router.use(createRinovyxDashboardRouter(pool));
  return router;
}
