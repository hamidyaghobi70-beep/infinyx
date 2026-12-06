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

const DATE = /^\d{4}-\d{2}-\d{2}$/u;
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
function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Manual, owner-authorized suspension commands. No scheduler or background
 * worker is started by this router. Disputed statements fail closed because
 * this release has no line-level dispute model.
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
    if (!body || Object.keys(body).length !== 1 || !validDate(body.settlementDate)) {
      response.status(400).json({ error: "invalid_settlement_date" }); return;
    }

    const settlementDate = body.settlementDate;
    const cutoff = getRinovyxSettlementCutoff(settlementDate);
    const now = new Date();
    if (now.getTime() < cutoff.getTime()) {
      response.status(409).json({ error: "settlement_cutoff_not_reached" }); return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["rinovyx-service:" + tenantId]);
        const active = await tx.query<{ suspension_id: string; minimum_until: Date | string }>(
          `SELECT suspension_id::text AS suspension_id, minimum_until
             FROM rinovyx_merchant_service_suspensions
            WHERE tenant_id = $1 AND lifted_at IS NULL
            FOR UPDATE`, [tenantId]
        );
        if (active[0]) return { kind: "already_suspended" as const, suspensionId: active[0].suspension_id };

        const statements = await tx.query<{
          statement_id: string; settlement_date: string; state: string; amount_due_minor_units: string;
        }>(
          `SELECT statement_id::text AS statement_id, settlement_date::text AS settlement_date, state,
                  amount_due_minor_units::text AS amount_due_minor_units
             FROM rinovyx_daily_settlement_statements
            WHERE tenant_id = $1 AND settlement_date <= $2::date
              AND amount_due_minor_units > 0 AND state IN ('open','closed','overdue','disputed')
            ORDER BY settlement_date ASC, currency_code ASC
            FOR UPDATE`, [tenantId, settlementDate]
        );
        if (statements.some(row => row.state === "disputed")) {
          return { kind: "dispute_review_required" as const };
        }
        if (statements.some(row => row.state === "open")) {
          return { kind: "statement_not_closed" as const };
        }
        const overdue = statements.filter(row => row.state === "closed" || row.state === "overdue");
        if (overdue.length === 0) return { kind: "no_undisputed_overdue_balance" as const };

        // The cutoff determines when a balance becomes overdue, but the
        // minimum duration must start when this manual command actually enforces
        // the suspension. Otherwise a late operator action could create a
        // suspension whose 24-hour minimum had already elapsed.
        const suspendedAt = new Date();
        const effectiveMinimumUntil = getRinovyxMinimumSuspensionUntil(suspendedAt);
        const suspensionId = randomUUID();
        const inserted = await tx.query<{ suspension_id: string }>(
          `INSERT INTO rinovyx_merchant_service_suspensions
             (suspension_id, tenant_id, statement_id, suspended_at, minimum_until)
           VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz, $5::timestamptz)
           ON CONFLICT (tenant_id) WHERE lifted_at IS NULL DO NOTHING
           RETURNING suspension_id::text AS suspension_id`,
          [suspensionId, tenantId, overdue[0]!.statement_id, suspendedAt.toISOString(), effectiveMinimumUntil.toISOString()]
        );
        if (!inserted[0]) {
          const current = await tx.query<{ suspension_id: string }>(
            `SELECT suspension_id::text AS suspension_id
               FROM rinovyx_merchant_service_suspensions
              WHERE tenant_id = $1 AND lifted_at IS NULL`, [tenantId]
          );
          return { kind: "already_suspended" as const, suspensionId: current[0]?.suspension_id ?? null };
        }
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.merchant_suspension",
          resourceId: suspensionId
        }, tx);
        return { kind: "suspended" as const, suspensionId, suspendedAt: suspendedAt.toISOString(), minimumUntil: effectiveMinimumUntil.toISOString() };
      }
    }).then(result => {
      if (result.kind === "dispute_review_required") { response.status(409).json({ error: "dispute_review_required" }); return; }
      if (result.kind === "statement_not_closed") { response.status(409).json({ error: "statement_not_closed" }); return; }
      if (result.kind === "no_undisputed_overdue_balance") { response.status(409).json({ error: "no_undisputed_overdue_balance" }); return; }
      response.status(200).json({ suspended: true, idempotent: result.kind === "already_suspended",
        suspensionId: result.suspensionId,
        ...(result.kind === "suspended" ? { suspendedAt: result.suspendedAt, minimumUntil: result.minimumUntil } : {}) });
    }).catch(error => fail(response, error));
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
            WHERE tenant_id = $1 AND amount_due_minor_units > 0
              AND state IN ('closed','overdue','disputed')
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
