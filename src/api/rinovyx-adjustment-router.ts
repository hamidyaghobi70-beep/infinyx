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
const MAX_BIGINT = 9_223_372_036_854_775_807n;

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
 * Adjustment lifecycle: proposed -> approved -> posted.
 * Only posting appends a negative commission_adjusted ledger entry. Posted
 * credits are allocated, FIFO, to future statements and never rewrite a
 * historical or settled statement.
 */
export function createRinovyxAdjustmentRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/commission/adjustments", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => tx.query(
        `SELECT adjustment_id::text AS adjustment_id, dispute_id::text AS dispute_id,
                assessment_id::text AS assessment_id, amount_minor_units::text AS amount_minor_units,
                currency_code, reason, state, proposed_by_user_id::text AS proposed_by_user_id,
                proposed_at, approved_by_user_id::text AS approved_by_user_id,
                approved_at, approval_reason, posted_by_user_id::text AS posted_by_user_id,
                posted_at
           FROM rinovyx_commission_adjustments
          WHERE tenant_id = $1 ORDER BY proposed_at DESC LIMIT 100`, [tenantId]
      )
    }).then(adjustments => response.status(200).json({ adjustments }))
      .catch(error => fail(response, error));
  });

  router.post("/commission/disputes/:disputeId/adjustments", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const disputeId = request.params.disputeId;
    if (typeof disputeId !== "string" || !UUID.test(disputeId)) {
      response.status(400).json({ error: "invalid_dispute_id" }); return;
    }
    const body = bodyObject(request);
    const amountText = body?.amountMinorUnits;
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (!body || Object.keys(body).some(key => !["amountMinorUnits", "reason"].includes(key)) ||
        typeof amountText !== "string" || !/^[1-9][0-9]{0,18}$/u.test(amountText) ||
        reason.length < 5 || reason.length > 1000 || CONTROL.test(reason)) {
      response.status(400).json({ error: "invalid_adjustment_proposal" }); return;
    }
    const amount = BigInt(amountText);
    if (amount > MAX_BIGINT) { response.status(422).json({ error: "adjustment_amount_out_of_range" }); return; }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.adjustment.propose", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const disputes = await tx.query<{
          assessment_id: string; state: string; submitted_by_user_id: string;
        }>(
          `SELECT assessment_id::text AS assessment_id, state,
                  submitted_by_user_id::text AS submitted_by_user_id
             FROM rinovyx_commission_disputes
            WHERE tenant_id = $1 AND dispute_id = $2::uuid FOR UPDATE`, [tenantId, disputeId]
        );
        const dispute = disputes[0];
        if (!dispute) return { kind: "not_found" as const };
        if (dispute.state !== "approved") return { kind: "dispute_not_approved" as const };
        if (dispute.submitted_by_user_id === principal.userId) return { kind: "submitter_cannot_propose" as const };
        const assessments = await tx.query<{ commission_minor_units: string; currency_code: string }>(
          `SELECT commission_minor_units::text AS commission_minor_units, currency_code
             FROM rinovyx_commission_assessments
            WHERE tenant_id = $1 AND assessment_id = $2::uuid FOR UPDATE`,
          [tenantId, dispute.assessment_id]
        );
        const assessment = assessments[0];
        if (!assessment) return { kind: "not_found" as const };
        const existing = await tx.query<{ adjustment_id: string; state: string }>(
          `SELECT adjustment_id::text AS adjustment_id, state
             FROM rinovyx_commission_adjustments
            WHERE tenant_id = $1 AND dispute_id = $2::uuid`, [tenantId, disputeId]
        );
        if (existing[0]) return { kind: "existing" as const, adjustmentId: existing[0].adjustment_id, state: existing[0].state };
        const reserved = await tx.query<{ amount: string }>(
          `SELECT COALESCE(SUM(amount_minor_units), 0)::text AS amount
             FROM rinovyx_commission_adjustments
            WHERE tenant_id = $1 AND assessment_id = $2::uuid
              AND state IN ('proposed','approved','posted')`, [tenantId, dispute.assessment_id]
        );
        if (amount + BigInt(reserved[0]?.amount ?? "0") > BigInt(assessment.commission_minor_units)) {
          return { kind: "amount_exceeds_assessed_commission" as const };
        }
        const adjustmentId = randomUUID();
        await tx.query(
          `INSERT INTO rinovyx_commission_adjustments
             (adjustment_id, tenant_id, dispute_id, assessment_id, amount_minor_units,
              currency_code, reason, idempotency_key, state, proposed_by_user_id)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::bigint, $6, $7, $8, 'proposed', $9::uuid)`,
          [adjustmentId, tenantId, disputeId, dispute.assessment_id, amount.toString(),
            assessment.currency_code, reason, `adjustment-proposal:${disputeId}`, principal.userId]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.commission_adjustment", resourceId: adjustmentId
        }, tx);
        return { kind: "created" as const, adjustmentId };
      }
    }).then(result => {
      if (result.kind === "not_found") { response.status(404).json({ error: "dispute_not_found" }); return; }
      if (result.kind === "dispute_not_approved") { response.status(409).json({ error: "dispute_not_approved" }); return; }
      if (result.kind === "submitter_cannot_propose") { response.status(409).json({ error: "dispute_submitter_cannot_propose_adjustment" }); return; }
      if (result.kind === "amount_exceeds_assessed_commission") { response.status(409).json({ error: "adjustment_exceeds_remaining_commission" }); return; }
      response.status(result.kind === "created" ? 201 : 200).json({
        adjustmentId: result.adjustmentId, state: result.kind === "created" ? "proposed" : result.state,
        idempotent: result.kind === "existing"
      });
    }).catch(error => fail(response, error));
  });

  router.post("/commission/adjustments/:adjustmentId/approve", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const adjustmentId = request.params.adjustmentId;
    if (typeof adjustmentId !== "string" || !UUID.test(adjustmentId)) {
      response.status(400).json({ error: "invalid_adjustment_id" }); return;
    }
    const body = bodyObject(request);
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (!body || Object.keys(body).some(key => key !== "reason") || reason.length < 5 || reason.length > 1000 || CONTROL.test(reason)) {
      response.status(400).json({ error: "invalid_adjustment_approval" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const rows = await tx.query<{ state: string; proposed_by_user_id: string }>(
          `SELECT state, proposed_by_user_id::text AS proposed_by_user_id
             FROM rinovyx_commission_adjustments
            WHERE tenant_id = $1 AND adjustment_id = $2::uuid FOR UPDATE`,
          [tenantId, adjustmentId]
        );
        const adjustment = rows[0];
        if (!adjustment) return { kind: "not_found" as const };
        if (adjustment.proposed_by_user_id === principal.userId) return { kind: "self_approval" as const };
        if (adjustment.state !== "proposed") return { kind: "not_proposed" as const };
        await tx.query(
          `UPDATE rinovyx_commission_adjustments
              SET state = 'approved', approved_by_user_id = $3::uuid,
                  approved_at = now(), approval_reason = $4
            WHERE tenant_id = $1 AND adjustment_id = $2::uuid`,
          [tenantId, adjustmentId, principal.userId, reason]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.commission_adjustment", resourceId: adjustmentId
        }, tx);
        return { kind: "approved" as const };
      }
    }).then(result => {
      if (result.kind === "not_found") { response.status(404).json({ error: "adjustment_not_found" }); return; }
      if (result.kind === "self_approval") { response.status(409).json({ error: "adjustment_self_approval_not_allowed" }); return; }
      if (result.kind === "not_proposed") { response.status(409).json({ error: "adjustment_not_proposed" }); return; }
      response.status(200).json({ adjustmentId, state: "approved", financialLedgerChanged: false });
    }).catch(error => fail(response, error));
  });

  router.post("/commission/adjustments/:adjustmentId/post", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const adjustmentId = request.params.adjustmentId;
    if (typeof adjustmentId !== "string" || !UUID.test(adjustmentId)) {
      response.status(400).json({ error: "invalid_adjustment_id" }); return;
    }
    const body = bodyObject(request);
    if (!body || Object.keys(body).length !== 0) {
      response.status(400).json({ error: "empty_body_required" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        // Use the same tenant/date advisory lock as daily close and dispute intake
        // before taking row locks. This prevents posting from racing a statement close.
        const dateRows = await tx.query<{ settlement_date: string }>(
          `SELECT a.assessment_id, ca.settlement_date::text AS settlement_date
             FROM rinovyx_commission_adjustments a
             JOIN rinovyx_commission_assessments ca
               ON ca.tenant_id = a.tenant_id AND ca.assessment_id = a.assessment_id
            WHERE a.tenant_id = $1 AND a.adjustment_id = $2::uuid`,
          [tenantId, adjustmentId]
        );
        const settlementDate = dateRows[0]?.settlement_date;
        if (!settlementDate) return { kind: "not_found" as const };
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`rinovyx-settlement:${tenantId}:${settlementDate}`]
        );
        const rows = await tx.query<{
          state: string; amount_minor_units: string; currency_code: string;
          proposed_by_user_id: string; approved_by_user_id: string | null;
          dispute_id: string; assessment_id: string; statement_id: string | null;
          prior_statement_state: string | null; commission_minor_units: string;
        }>(
          `SELECT a.state, a.amount_minor_units::text AS amount_minor_units, a.currency_code,
                  a.proposed_by_user_id::text AS proposed_by_user_id,
                  a.approved_by_user_id::text AS approved_by_user_id,
                  a.dispute_id::text AS dispute_id, a.assessment_id::text AS assessment_id,
                  d.statement_id::text AS statement_id, d.prior_statement_state,
                  ca.commission_minor_units::text AS commission_minor_units
             FROM rinovyx_commission_adjustments a
             JOIN rinovyx_commission_disputes d
               ON d.tenant_id = a.tenant_id AND d.dispute_id = a.dispute_id
             JOIN rinovyx_commission_assessments ca
               ON ca.tenant_id = a.tenant_id AND ca.assessment_id = a.assessment_id
            WHERE a.tenant_id = $1 AND a.adjustment_id = $2::uuid
            FOR UPDATE OF a, d, ca`,
          [tenantId, adjustmentId]
        );
        const adjustment = rows[0];
        if (!adjustment) return { kind: "not_found" as const };
        if (adjustment.state === "posted") return { kind: "existing" as const };
        if (adjustment.state !== "approved") return { kind: "not_approved" as const };
        if (adjustment.proposed_by_user_id === principal.userId) return { kind: "actor_separation_required" as const };
        await tx.query(
          `INSERT INTO rinovyx_financial_ledger
             (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
              amount_minor_units, idempotency_key, metadata)
           VALUES ($1::uuid, $2, 'commission_adjusted', $3::uuid, $4, $5::bigint,
                   $6, jsonb_build_object('adjustmentId', $3::text, 'effect', 'future_statement_credit'))`,
          [randomUUID(), tenantId, adjustmentId, adjustment.currency_code,
            (-BigInt(adjustment.amount_minor_units)).toString(), `commission-adjustment-posted:${adjustmentId}`]
        );
        await tx.query(
          `UPDATE rinovyx_commission_adjustments
              SET state = 'posted', posted_by_user_id = $3::uuid, posted_at = now()
            WHERE tenant_id = $1 AND adjustment_id = $2::uuid AND state = 'approved'`,
          [tenantId, adjustmentId, principal.userId]
        );
        await tx.query(
          `UPDATE rinovyx_commission_disputes
              SET state = 'adjusted'
            WHERE tenant_id = $1 AND dispute_id = $2::uuid AND state = 'approved'`,
          [tenantId, adjustment.dispute_id]
        );
        // Release the approved dispute hold only after the credit is durably
        // posted. Restore the original operational states; financial history
        // remains unchanged and the credit is consumed by a future close.
        await tx.query(
          `UPDATE rinovyx_commission_assessments
              SET state = 'payable'
            WHERE tenant_id = $1 AND assessment_id = $2::uuid AND state = 'disputed'`,
          [tenantId, adjustment.assessment_id]
        );
        if (adjustment.statement_id &&
            (adjustment.prior_statement_state === "closed" || adjustment.prior_statement_state === "overdue")) {
          // Legacy whole-statement disputes used state='disputed'. Restore that
          // state separately; current line-level holds keep the statement state.
          await tx.query(
            `UPDATE rinovyx_daily_settlement_statements
                SET state = $3, updated_at = now()
              WHERE tenant_id = $1 AND statement_id = $2::uuid AND state = 'disputed'`,
            [tenantId, adjustment.statement_id, adjustment.prior_statement_state]
          );
          // Release the exact assessment hold only after the credit is durably
          // posted. If the undisputed portion was already paid, reopen only the
          // remaining amount; the posted credit is still allocated to future days.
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
            [tenantId, adjustment.statement_id, adjustment.commission_minor_units]
          );
        }
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.commission_adjustment", resourceId: adjustmentId
        }, tx);
        return { kind: "posted" as const };
      }
    }).then(result => {
      if (result.kind === "not_found") { response.status(404).json({ error: "adjustment_not_found" }); return; }
      if (result.kind === "not_approved") { response.status(409).json({ error: "adjustment_not_approved" }); return; }
      if (result.kind === "actor_separation_required") { response.status(409).json({ error: "adjustment_actor_separation_required" }); return; }
      response.status(200).json({ adjustmentId, state: result.kind === "existing" ? "posted" : "posted",
        idempotent: result.kind === "existing", financialLedgerChanged: result.kind === "posted",
        statementBalanceChanged: false, creditAppliedToFutureStatement: false, disputeState: "adjusted" });
    }).catch(error => fail(response, error));
  });

  return router;
}
