import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const REASONS = new Set(["order_cancelled","order_refunded","duplicate_order","incorrect_attribution","incorrect_amount","other"]);

function tenantIdFrom(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}
function bodyObject(request: Request): Record<string, unknown> | null {
  const value: unknown = request.body;
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function fail(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found_or_forbidden" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/**
 * Tenant dispute intake and owner review. Approved disputes freeze the affected
 * commission line and statement but do not post a financial adjustment. A
 * separate posted-adjustment operation is required to change any balance.
 */
export function createRinovyxDisputeRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/commission/disputes", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => tx.query(
        `SELECT dispute_id::text AS dispute_id, assessment_id::text AS assessment_id,
                statement_id::text AS statement_id, submitted_by_user_id::text AS submitted_by_user_id,
                reason_code, description, evidence_reference, state,
                reviewed_by_user_id::text AS reviewed_by_user_id, review_reason,
                submitted_at, reviewed_at
           FROM rinovyx_commission_disputes
          WHERE tenant_id = $1
          ORDER BY submitted_at DESC
          LIMIT 100`, [tenantId]
      )
    }).then(disputes => response.status(200).json({ disputes }))
      .catch(error => fail(response, error));
  });

  router.post("/commission/assessments/:assessmentId/disputes", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const assessmentId = request.params.assessmentId;
    if (typeof assessmentId !== "string" || !UUID.test(assessmentId)) {
      response.status(400).json({ error: "invalid_assessment_id" }); return;
    }
    const body = bodyObject(request);
    const reasonCode = body?.reasonCode;
    const description = typeof body?.description === "string" ? body.description.trim() : "";
    const evidenceReference = body?.evidenceReference;
    if (!body || Object.keys(body).some(key => !["reasonCode","description","evidenceReference"].includes(key)) ||
        typeof reasonCode !== "string" || !REASONS.has(reasonCode) ||
        description.length < 20 || description.length > 2000 || CONTROL.test(description) ||
        (evidenceReference !== undefined && (typeof evidenceReference !== "string" ||
          evidenceReference.length > 500 || CONTROL.test(evidenceReference)))) {
      response.status(400).json({ error: "invalid_dispute_submission" }); return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.dispute.submit", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const initial = await tx.query<{ settlement_date: string }>(
          `SELECT settlement_date::text AS settlement_date
             FROM rinovyx_commission_assessments
            WHERE tenant_id = $1 AND assessment_id = $2::uuid`,
          [tenantId, assessmentId]
        );
        if (!initial[0]) return { kind: "not_found" as const };
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          ["rinovyx-settlement:" + tenantId + ":" + initial[0].settlement_date]
        );
        const assessments = await tx.query<{ state: string; settlement_date: string; commission_minor_units: string }>(
          `SELECT state, settlement_date::text AS settlement_date,
                  commission_minor_units::text AS commission_minor_units
             FROM rinovyx_commission_assessments
            WHERE tenant_id = $1 AND assessment_id = $2::uuid
            FOR UPDATE`, [tenantId, assessmentId]
        );
        const assessment = assessments[0];
        if (!assessment) return { kind: "not_found" as const };
        if (assessment.state !== "payable") return { kind: "assessment_not_disputable" as const };

        const itemRows = await tx.query<{ statement_id: string; state: string; settled_at: Date | string | null }>(
          `SELECT s.statement_id::text AS statement_id, s.state, s.settled_at
             FROM rinovyx_daily_settlement_items i
             JOIN rinovyx_daily_settlement_statements s
               ON s.tenant_id = i.tenant_id AND s.statement_id = i.statement_id
            WHERE i.tenant_id = $1 AND i.assessment_id = $2::uuid
            FOR UPDATE OF s`, [tenantId, assessmentId]
        );
        const statement = itemRows[0];
        if (statement?.state === "settled" || statement?.settled_at) {
          return { kind: "already_settled" as const };
        }
        if (statement?.state === "disputed") return { kind: "statement_already_disputed" as const };
        if (statement && !["open","closed","overdue"].includes(statement.state)) {
          return { kind: "statement_not_disputable" as const };
        }

        if (statement && (statement.state === "closed" || statement.state === "overdue")) {
          const held = await tx.query<{ statement_id: string }>(
            `UPDATE rinovyx_daily_settlement_statements
                SET disputed_amount_minor_units = disputed_amount_minor_units + $3::bigint,
                    updated_at = now()
              WHERE tenant_id = $1 AND statement_id = $2::uuid
                AND state IN ('closed','overdue')
                AND disputed_amount_minor_units + $3::bigint <= amount_due_minor_units
              RETURNING statement_id::text AS statement_id`,
            [tenantId, statement.statement_id, assessment.commission_minor_units]
          );
          if (held.length !== 1) return { kind: "statement_balance_inconsistent" as const };
        }
        const disputeId = randomUUID();
        await tx.query(
          `INSERT INTO rinovyx_commission_disputes
             (dispute_id, tenant_id, assessment_id, statement_id, submitted_by_user_id,
              reason_code, description, evidence_reference, prior_assessment_state,
              prior_statement_state, state)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid,
                   $6, $7, $8, $9, $10, 'submitted')`,
          [disputeId, tenantId, assessmentId, statement?.statement_id ?? null,
            principal.userId, reasonCode, description, evidenceReference ?? null,
            assessment.state, statement?.state ?? null]
        );
        await tx.query(
          `UPDATE rinovyx_commission_assessments
              SET state = 'disputed'
            WHERE tenant_id = $1 AND assessment_id = $2::uuid AND state = 'payable'`,
          [tenantId, assessmentId]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.commission_dispute", resourceId: disputeId
        }, tx);
        return { kind: "created" as const, disputeId, statementId: statement?.statement_id ?? null };
      }
    }).then(result => {
      if (result.kind === "not_found") { response.status(404).json({ error: "assessment_not_found" }); return; }
      if (result.kind === "assessment_not_disputable") { response.status(409).json({ error: "assessment_not_disputable" }); return; }
      if (result.kind === "already_settled") { response.status(409).json({ error: "statement_already_settled" }); return; }
      if (result.kind === "statement_already_disputed") { response.status(409).json({ error: "statement_already_disputed" }); return; }
      if (result.kind === "statement_not_disputable") { response.status(409).json({ error: "statement_not_disputable" }); return; }
      if (result.kind === "statement_balance_inconsistent") { response.status(409).json({ error: "statement_balance_inconsistent" }); return; }
      response.status(201).json({ disputeId: result.disputeId, statementId: result.statementId, state: "submitted", financialAdjustmentPosted: false });
    }).catch(error => fail(response, error));
  });

  router.post("/commission/disputes/:disputeId/review", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const disputeId = request.params.disputeId;
    if (typeof disputeId !== "string" || !UUID.test(disputeId)) {
      response.status(400).json({ error: "invalid_dispute_id" }); return;
    }
    const body = bodyObject(request);
    const decision = body?.decision;
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (!body || Object.keys(body).some(key => key !== "decision" && key !== "reason") ||
        !["approve","reject"].includes(String(decision)) ||
        reason.length < 5 || reason.length > 1000 || CONTROL.test(reason)) {
      response.status(400).json({ error: "invalid_dispute_review" }); return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.dispute.review", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        // Serialize rejection/restoration with the same tenant/date lock used by
        // settlement close and dispute intake before taking any row locks.
        const dateRows = await tx.query<{ settlement_date: string }>(
          `SELECT a.settlement_date::text AS settlement_date
             FROM rinovyx_commission_disputes d
             JOIN rinovyx_commission_assessments a
               ON a.tenant_id = d.tenant_id AND a.assessment_id = d.assessment_id
            WHERE d.tenant_id = $1 AND d.dispute_id = $2::uuid`,
          [tenantId, disputeId]
        );
        const settlementDate = dateRows[0]?.settlement_date;
        if (!settlementDate) return { kind: "not_found" as const };
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`rinovyx-settlement:${tenantId}:${settlementDate}`]
        );
        const rows = await tx.query<{
          assessment_id: string; statement_id: string | null; submitted_by_user_id: string;
          state: string; prior_assessment_state: string; prior_statement_state: string | null;
          commission_minor_units: string;
        }>(
          `SELECT d.assessment_id::text AS assessment_id, d.statement_id::text AS statement_id,
                  d.submitted_by_user_id::text AS submitted_by_user_id, d.state,
                  d.prior_assessment_state, d.prior_statement_state,
                  a.commission_minor_units::text AS commission_minor_units
             FROM rinovyx_commission_disputes d
             JOIN rinovyx_commission_assessments a
               ON a.tenant_id = d.tenant_id AND a.assessment_id = d.assessment_id
            WHERE d.tenant_id = $1 AND d.dispute_id = $2::uuid
            FOR UPDATE OF d, a`, [tenantId, disputeId]
        );
        const dispute = rows[0];
        if (!dispute) return { kind: "not_found" as const };
        if (dispute.submitted_by_user_id === principal.userId) return { kind: "self_review" as const };
        if (dispute.state !== "submitted") return { kind: "already_reviewed" as const };

        const nextState = decision as "approve" | "reject";
        await tx.query(
          `UPDATE rinovyx_commission_disputes
              SET state = $3, reviewed_by_user_id = $4::uuid,
                  review_reason = $5, reviewed_at = now()
            WHERE tenant_id = $1 AND dispute_id = $2::uuid`,
          [tenantId, disputeId, nextState === "approve" ? "approved" : "rejected", principal.userId, reason]
        );

        if (nextState === "reject") {
          await tx.query(
            `UPDATE rinovyx_commission_assessments
                SET state = $3
              WHERE tenant_id = $1 AND assessment_id = $2::uuid
                AND state = 'disputed'
                AND NOT EXISTS (
                  SELECT 1 FROM rinovyx_commission_disputes d
                   WHERE d.tenant_id = $1 AND d.assessment_id = $2::uuid
                     AND d.dispute_id <> $4::uuid AND d.state IN ('submitted','approved')
                )`,
            [tenantId, dispute.assessment_id, dispute.prior_assessment_state, disputeId]
          );
          if (dispute.statement_id &&
              (dispute.prior_statement_state === "closed" || dispute.prior_statement_state === "overdue")) {
            await tx.query(
              `WITH verified AS (
                 SELECT COALESCE(SUM(amount_minor_units), 0)::bigint AS paid_minor_units
                   FROM rinovyx_settlement_payment_submissions
                  WHERE tenant_id = $1 AND statement_id = $2::uuid AND state = 'verified'
               )
               UPDATE rinovyx_daily_settlement_statements s
                  SET disputed_amount_minor_units = s.disputed_amount_minor_units - $3::bigint,
                      state = CASE
                        WHEN s.state = 'settled'
                         AND s.amount_due_minor_units - (s.disputed_amount_minor_units - $3::bigint) > verified.paid_minor_units
                        THEN 'closed' ELSE s.state END,
                      settled_at = CASE
                        WHEN s.state = 'settled'
                         AND s.amount_due_minor_units - (s.disputed_amount_minor_units - $3::bigint) > verified.paid_minor_units
                        THEN NULL ELSE s.settled_at END,
                      updated_at = now()
                 FROM verified
                WHERE s.tenant_id = $1 AND s.statement_id = $2::uuid
                  AND s.state IN ('closed','overdue','settled')
                  AND s.disputed_amount_minor_units >= $3::bigint`,
              [tenantId, dispute.statement_id, dispute.commission_minor_units]
            );
          }
        }
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.commission_dispute", resourceId: disputeId
        }, tx);
        return { kind: "reviewed" as const, state: nextState === "approve" ? "approved" : "rejected" };
      }
    }).then(result => {
      if (result.kind === "not_found") { response.status(404).json({ error: "dispute_not_found" }); return; }
      if (result.kind === "self_review") { response.status(409).json({ error: "self_review_not_allowed" }); return; }
      if (result.kind === "already_reviewed") { response.status(409).json({ error: "dispute_already_reviewed" }); return; }
      response.status(200).json({ disputeId, state: result.state, financialAdjustmentPosted: false });
    }).catch(error => fail(response, error));
  });

  return router;
}
