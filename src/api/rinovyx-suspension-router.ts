import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function tenantIdFrom(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}

/**
 * DEC-FIN-09: V0.1 exposes no tenant-owner suspension or reactivation action.
 * Any restriction or release requires a separately approved platform-finance
 * workflow with independent review and audit. No automatic timer is active.
 */
export function createRinovyxSuspensionRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const rejectTenantAction = (request: Request, response: Response): void => {
    if (!getAuthenticatedPrincipal(request)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    if (!tenantIdFrom(request, response)) return;
    const body = request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body as Record<string, unknown> : null;
    if (!body || Object.keys(body).length !== 0) {
      response.status(400).json({ error: "empty_body_required" });
      return;
    }
    response.status(409).json({ error: "independent_finance_review_required" });
  };

  router.post("/commission/suspensions/start", rejectTenantAction);
  router.post("/commission/suspensions/reactivate", rejectTenantAction);
  return router;
}
