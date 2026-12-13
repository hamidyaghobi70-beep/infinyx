import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { canReactivateRinovyxMerchant, getRinovyxMinimumSuspensionUntil, getRinovyxSettlementCutoff } from "../core/rinovyx-daily-settlement-policy.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function tenantIdFrom(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}
function fail(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found_or_forbidden" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/**
 * Manual, owner-authorized suspension commands. No scheduler or background
 * worker is started by this router. Only undisputed payable balances can
 * trigger suspension; legacy whole-statement disputes fail closed.
 */
export function createRinovyxSuspensionRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.post("/commission/suspensions/start", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const body = request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body as Record<string, unknown> : null;
    if (!body || Object.keys(body).length !== 0) {
      response.status(400).json({ error: "empty_body_required" }); return;
    }

    // Founder-approved DEC-FIN-09: V0.1 permits a 24-hour due clock and
    // manual finance review only. No arrears-based access restriction is
    // authorized; future restrictions require a separate Founder decision.
    response.status(404).json({ error: "commission_suspension_not_enabled_in_v01" });
  });

  router.post("/commission/suspensions/reactivate", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const body = request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body as Record<string, unknown> : null;
    if (!body || Object.keys(body).length !== 0) {
      response.status(400).json({ error: "empty_body_required" }); return;
    }

    const correlationId = randomUUID();
    const now = new Date();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["rinovyx-service:" + tenantId]);
        const rows = await tx.query<{
          suspension_id: string; minimum_until: Date | string;
        }>(
          `SELECT suspension_id::text AS suspension_id, minimum_until
             FROM rinovyx_merchant_service_suspensions
            WHERE tenant_id = $1 AND lifted_at IS NULL
            FOR UPDATE`, [tenantId]
        );
        const active = rows[0];
        if (!active) return { kind: "not_suspended" as const };
        const unpaid = await tx.query<{ state: string; amount_due_minor_units: string }>(
          `SELECT state, amount_due_minor_units::text AS amount_due_minor_units
             FROM rinovyx_daily_settlement_statements
            WHERE tenant_id = $1 AND state IN ('closed','overdue','disputed')
               AND (state = 'disputed' OR amount_due_minor_units > disputed_amount_minor_units)
            FOR UPDATE`, [tenantId]
        );
        if (unpaid.some(row => row.state === "disputed")) return { kind: "dispute_review_required" as const };
        const allPaid = unpaid.length === 0;
        const minimumUntil = active.minimum_until instanceof Date
          ? active.minimum_until : new Date(active.minimum_until);
        if (!canReactivateRinovyxMerchant({
          now, minimumSuspensionUntil: minimumUntil,
          allUndisputedStatementsVerifiedPaid: allPaid
        })) {
          return { kind: "reactivation_conditions_not_met" as const, minimumUntil: minimumUntil.toISOString(), allPaid };
        }
        await tx.query(
          `UPDATE rinovyx_merchant_service_suspensions
              SET lifted_at = $3::timestamptz,
                  lift_reason = 'minimum_elapsed_and_all_statements_verified_paid'
            WHERE tenant_id = $1 AND suspension_id = $2::uuid AND lifted_at IS NULL`,
          [tenantId, active.suspension_id, now.toISOString()]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.merchant_reactivation",
          resourceId: active.suspension_id
        }, tx);
        return { kind: "reactivated" as const, suspensionId: active.suspension_id };
      }
    }).then(result => {
      if (result.kind === "not_suspended") { response.status(409).json({ error: "merchant_not_suspended" }); return; }
      if (result.kind === "dispute_review_required") { response.status(409).json({ error: "dispute_review_required" }); return; }
      if (result.kind === "reactivation_conditions_not_met") {
        response.status(409).json({ error: "reactivation_conditions_not_met",
          minimumUntil: result.minimumUntil, allStatementsPaid: result.allPaid }); return;
      }
      response.status(200).json({ reactivated: true, idempotent: false, suspensionId: result.suspensionId });
    }).catch(error => fail(response, error));
  });

  return router;
}
