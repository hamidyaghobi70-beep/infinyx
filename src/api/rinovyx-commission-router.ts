import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { calculateRinovyxCommissionMinorUnits, DEFAULT_RINOVYX_COMMISSION_RATE_BPS } from "../core/rinovyx-commission-policy.js";
import { getRinovyxSettlementDate } from "../core/rinovyx-daily-settlement-policy.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const MAX_BIGINT = 9_223_372_036_854_775_807n;

interface OrderAssessmentRow {
  readonly order_id: string;
  readonly campaign_id: string | null;
  readonly status: "draft" | "confirmed" | "fulfilled" | "cancelled";
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
  readonly total_minor_units: string;
  readonly fulfilled_at: Date | string | null;
}
interface AssessmentRow {
  readonly assessment_id: string;
  readonly order_id: string;
  readonly currency_code: string;
  readonly eligible_net_minor_units: string;
  readonly rate_bps: number;
  readonly commission_minor_units: string;
  readonly settlement_date: string;
  readonly state: string;
}
interface StatementGroup {
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
  readonly gross_minor_units: string;
}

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
function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * RINOVYX commission runtime foundation.
 * Assessment requires an explicit seller attestation that the customer paid.
 * Only fulfilled, campaign-attributed orders are eligible. Current order schema
 * has no separate tax/shipping fields, so total_minor_units is the merchandise
 * basis for this release. No customer funds are held or transferred here.
 */
export function createRinovyxCommissionRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.post("/commission/rates", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const body = bodyObject(request);
    const rateBps = body?.rateBps;
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (!body || Object.keys(body).some(key => key !== "rateBps" && key !== "reason") ||
        !Number.isSafeInteger(rateBps) || (rateBps as number) < 0 || (rateBps as number) > 10000 ||
        reason.length < 5 || reason.length > 500 || CONTROL.test(reason)) {
      response.status(400).json({ error: "invalid_commission_rate_rule" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          ["rinovyx-commission-rate:" + tenantId]
        );
        const versions = await tx.query<{ next_version: number }>(
          `SELECT COALESCE(MAX(version), 0) + 1 AS next_version
             FROM rinovyx_store_commission_rate_rules
            WHERE tenant_id = $1`, [tenantId]
        );
        const version = versions[0]?.next_version;
        if (!version || !Number.isSafeInteger(version)) throw new Error("Unable to allocate commission rate version.");
        const rateRuleId = randomUUID();
        const inserted = await tx.query<{ version: number; rate_bps: number; effective_at: Date | string }>(
          `INSERT INTO rinovyx_store_commission_rate_rules
             (rate_rule_id, tenant_id, version, rate_bps, created_by_user_id, reason)
           VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6)
           RETURNING version, rate_bps, effective_at`,
          [rateRuleId, tenantId, version, rateBps, principal.userId, reason]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.commission_rate_rule", resourceId: rateRuleId
        }, tx);
        return inserted[0];
      }
    }).then(rule => response.status(201).json({ rule }))
      .catch(error => fail(response, error));
  });

  router.get("/commission/statements", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => tx.query(
        `SELECT statement_id::text AS statement_id, settlement_date::text AS settlement_date,
                currency_code, currency_minor_unit_exponent,
                gross_commission_minor_units::text AS gross_commission_minor_units,
                adjustment_minor_units::text AS adjustment_minor_units,
                amount_due_minor_units::text AS amount_due_minor_units,
                disputed_amount_minor_units::text AS disputed_amount_minor_units,
                (amount_due_minor_units - disputed_amount_minor_units - COALESCE((
                   SELECT SUM(p.amount_minor_units)
                     FROM rinovyx_settlement_payment_submissions p
                    WHERE p.tenant_id = rinovyx_daily_settlement_statements.tenant_id
                      AND p.statement_id = rinovyx_daily_settlement_statements.statement_id
                      AND p.state = 'verified'
                 ), 0))::text AS payable_amount_minor_units,
                state, closed_at, settled_at
           FROM rinovyx_daily_settlement_statements
          WHERE tenant_id = $1
          ORDER BY settlement_date DESC, currency_code ASC
          LIMIT 90`, [tenantId]
      )
    }).then(statements => response.status(200).json({ statements }))
      .catch(error => fail(response, error));
  });

  router.post("/commission/orders/:orderId/assess", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" }); return;
    }
    const body = bodyObject(request);
    if (!body || Object.keys(body).length !== 1 || body.salePaymentConfirmed !== true) {
      response.status(400).json({ error: "seller_payment_confirmation_required" }); return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const orders = await tx.query<OrderAssessmentRow>(
          `SELECT order_id::text AS order_id, campaign_id::text AS campaign_id, status,
                  currency_code, currency_minor_unit_exponent,
                  total_minor_units::text AS total_minor_units, fulfilled_at
             FROM orders
            WHERE tenant_id = $1 AND order_id = $2::uuid
            FOR UPDATE`, [tenantId, orderId]
        );
        const order = orders[0];
        if (!order) return { kind: "not_found" as const };
        if (order.status !== "fulfilled" || !order.fulfilled_at || !order.campaign_id) {
          return { kind: "not_eligible" as const };
        }

        const existing = await tx.query<AssessmentRow>(
          `SELECT assessment_id::text AS assessment_id, order_id::text AS order_id,
                  currency_code, eligible_net_minor_units::text AS eligible_net_minor_units,
                  rate_bps, commission_minor_units::text AS commission_minor_units,
                  settlement_date::text AS settlement_date, state
             FROM rinovyx_commission_assessments
            WHERE tenant_id = $1 AND order_id = $2::uuid
            FOR UPDATE`, [tenantId, orderId]
        );
        if (existing[0]) return { kind: "existing" as const, assessment: existing[0] };

        const rateRows = await tx.query<{ rate_bps: number }>(
          `SELECT rate_bps
             FROM rinovyx_store_commission_rate_rules
            WHERE tenant_id = $1 AND effective_at <= now()
            ORDER BY version DESC
            LIMIT 1`, [tenantId]
        );
        const commissionRateBps = rateRows[0]?.rate_bps ?? DEFAULT_RINOVYX_COMMISSION_RATE_BPS;
        const eligible = BigInt(order.total_minor_units);
        const commission = calculateRinovyxCommissionMinorUnits(eligible, commissionRateBps);
        if (eligible <= 0n || commission <= 0n) return { kind: "not_eligible" as const };
        if (eligible > MAX_BIGINT || commission > MAX_BIGINT) {
          return { kind: "amount_out_of_range" as const };
        }
        const settlementDate = getRinovyxSettlementDate(
          order.fulfilled_at instanceof Date ? order.fulfilled_at : new Date(order.fulfilled_at)
        );
        // Serialize assessment against daily close so a late assessment cannot
        // silently appear after a statement has already been finalized.
        const settlementLockKey = `rinovyx-settlement:${tenantId}:${settlementDate}`;
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [settlementLockKey]);
        const closedStatement = await tx.query<{ state: string }>(
          `SELECT state FROM rinovyx_daily_settlement_statements
            WHERE tenant_id = $1 AND settlement_date = $2::date AND currency_code = $3
            FOR UPDATE`, [tenantId, settlementDate, order.currency_code]
        );
        if (closedStatement[0] && closedStatement[0].state !== "open") {
          return { kind: "settlement_closed" as const };
        }
        const assessmentId = randomUUID();
        const inserted = await tx.query<AssessmentRow>(
          `INSERT INTO rinovyx_commission_assessments
             (assessment_id, tenant_id, order_id, campaign_id, currency_code,
              currency_minor_unit_exponent, eligible_net_minor_units, rate_bps,
              commission_minor_units, settlement_date, state)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7::bigint, $8, $9::bigint, $10::date, 'payable')
           ON CONFLICT (tenant_id, order_id) DO NOTHING
           RETURNING assessment_id::text AS assessment_id, order_id::text AS order_id,
                     currency_code, eligible_net_minor_units::text AS eligible_net_minor_units,
                     rate_bps, commission_minor_units::text AS commission_minor_units,
                     settlement_date::text AS settlement_date, state`,
          [assessmentId, tenantId, orderId, order.campaign_id, order.currency_code,
            order.currency_minor_unit_exponent, eligible.toString(),
            commissionRateBps, commission.toString(), settlementDate]
        );
        if (!inserted[0]) {
          const raced = await tx.query<AssessmentRow>(
            `SELECT assessment_id::text AS assessment_id, order_id::text AS order_id,
                    currency_code, eligible_net_minor_units::text AS eligible_net_minor_units,
                    rate_bps, commission_minor_units::text AS commission_minor_units,
                    settlement_date::text AS settlement_date, state
               FROM rinovyx_commission_assessments
              WHERE tenant_id = $1 AND order_id = $2::uuid`, [tenantId, orderId]
          );
          return raced[0] ? { kind: "existing" as const, assessment: raced[0] } : { kind: "not_eligible" as const };
        }
        await tx.query(
          `INSERT INTO rinovyx_financial_ledger
             (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
              amount_minor_units, idempotency_key, metadata)
           VALUES ($1::uuid, $2, 'commission_assessed', $3::uuid, $4, $5::bigint,
                   $6, jsonb_build_object('orderId', $3::text, 'rateBps', $7::integer))`,
          [randomUUID(), tenantId, assessmentId, order.currency_code, commission.toString(),
            `commission-assessed:${orderId}`, commissionRateBps]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.commission_assessment",
          resourceId: assessmentId
        }, tx);
        return { kind: "created" as const, assessment: inserted[0] };
      }
    }).then(result => {
      if (result.kind === "not_found") { response.status(404).json({ error: "order_not_found" }); return; }
      if (result.kind === "not_eligible") { response.status(409).json({ error: "order_not_eligible_for_commission" }); return; }
      if (result.kind === "settlement_closed") { response.status(409).json({ error: "settlement_already_closed" }); return; }
      if (result.kind === "amount_out_of_range") { response.status(422).json({ error: "commission_amount_out_of_range" }); return; }
      response.status(result.kind === "created" ? 201 : 200).json({
        assessment: result.assessment,
        idempotent: result.kind === "existing"
      });
    }).catch(error => fail(response, error));
  });

  router.post("/commission/settlements/close", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const body = bodyObject(request);
    if (!body || Object.keys(body).length !== 1 ||
        typeof body.settlementDate !== "string" || !validDate(body.settlementDate)) {
      response.status(400).json({ error: "invalid_settlement_date" }); return;
    }
    const settlementDate = body.settlementDate;
    if (settlementDate >= getRinovyxSettlementDate(new Date())) {
      response.status(409).json({ error: "settlement_day_not_closed" }); return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const settlementLockKey = `rinovyx-settlement:${tenantId}:${settlementDate}`;
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [settlementLockKey]);
        const groups = await tx.query<StatementGroup>(
          `SELECT currency_code, currency_minor_unit_exponent,
                  SUM(commission_minor_units)::text AS gross_minor_units
             FROM rinovyx_commission_assessments
            WHERE tenant_id = $1 AND settlement_date = $2::date AND state = 'payable'
            GROUP BY currency_code, currency_minor_unit_exponent
            ORDER BY currency_code`, [tenantId, settlementDate]
        );
        const statements = [];
        for (const group of groups) {
          const gross = BigInt(group.gross_minor_units);
          if (gross > MAX_BIGINT) throw new RangeError("Daily commission exceeds the supported ledger amount.");
          await tx.query(
            `INSERT INTO rinovyx_daily_settlement_statements
               (statement_id, tenant_id, settlement_date, currency_code,
                currency_minor_unit_exponent, gross_commission_minor_units,
                adjustment_minor_units, amount_due_minor_units, state, closed_at)
             VALUES ($1::uuid, $2, $3::date, $4, $5, $6::bigint, 0, $6::bigint, 'open', NULL)
             ON CONFLICT (tenant_id, settlement_date, currency_code) DO NOTHING`,
            [randomUUID(), tenantId, settlementDate, group.currency_code,
              group.currency_minor_unit_exponent, gross.toString()]
          );
          const existing = await tx.query<{
            statement_id: string; state: string; amount_due_minor_units: string;
          }>(
            `SELECT statement_id::text AS statement_id, state,
                    amount_due_minor_units::text AS amount_due_minor_units
               FROM rinovyx_daily_settlement_statements
              WHERE tenant_id = $1 AND settlement_date = $2::date AND currency_code = $3
              FOR UPDATE`, [tenantId, settlementDate, group.currency_code]
          );
          const statement = existing[0];
          if (!statement) throw new Error("Settlement statement could not be materialized.");
          if (statement.state === "open") {
            await tx.query(
              `INSERT INTO rinovyx_daily_settlement_items
                 (tenant_id, statement_id, assessment_id, amount_minor_units)
               SELECT tenant_id, $2::uuid, assessment_id, commission_minor_units
                 FROM rinovyx_commission_assessments
                WHERE tenant_id = $1 AND settlement_date = $3::date AND currency_code = $4
                  AND state = 'payable'
               ON CONFLICT (tenant_id, assessment_id) DO NOTHING`,
              [tenantId, statement.statement_id, settlementDate, group.currency_code]
            );
            // Consume posted credits FIFO. Unused credit remains available for a later
            // statement; historical statements are never rewritten.
            let creditRemaining = gross;
            let appliedCredit = 0n;
            const availableCredits = await tx.query<{ adjustment_id: string; remaining_minor_units: string }>(
              `SELECT a.adjustment_id::text AS adjustment_id,
                      (a.amount_minor_units - COALESCE((
                        SELECT SUM(x.amount_minor_units)
                          FROM rinovyx_daily_settlement_adjustment_allocations x
                         WHERE x.tenant_id = a.tenant_id AND x.adjustment_id = a.adjustment_id
                      ), 0))::text AS remaining_minor_units
                 FROM rinovyx_commission_adjustments a
                WHERE a.tenant_id = $1 AND a.currency_code = $2 AND a.state = 'posted'
                  AND a.amount_minor_units > COALESCE((
                    SELECT SUM(x.amount_minor_units)
                      FROM rinovyx_daily_settlement_adjustment_allocations x
                     WHERE x.tenant_id = a.tenant_id AND x.adjustment_id = a.adjustment_id
                  ), 0)
                ORDER BY a.posted_at ASC, a.adjustment_id ASC
                FOR UPDATE OF a`,
              [tenantId, group.currency_code]
            );
            for (const credit of availableCredits) {
              if (creditRemaining <= 0n) break;
              const available = BigInt(credit.remaining_minor_units);
              const allocation = available < creditRemaining ? available : creditRemaining;
              if (allocation <= 0n) continue;
              await tx.query(
                `INSERT INTO rinovyx_daily_settlement_adjustment_allocations
                   (tenant_id, statement_id, adjustment_id, amount_minor_units)
                 VALUES ($1, $2::uuid, $3::uuid, $4::bigint)
                 ON CONFLICT (tenant_id, statement_id, adjustment_id) DO NOTHING`,
                [tenantId, statement.statement_id, credit.adjustment_id, allocation.toString()]
              );
              appliedCredit += allocation;
              creditRemaining -= allocation;
            }
            await tx.query(
              `UPDATE rinovyx_daily_settlement_statements
                  SET gross_commission_minor_units = $3::bigint,
                      adjustment_minor_units = $4::bigint,
                      amount_due_minor_units = $5::bigint,
                      state = 'closed', closed_at = COALESCE(closed_at, now()), updated_at = now()
                WHERE tenant_id = $1 AND statement_id = $2::uuid AND state = 'open'`,
              [tenantId, statement.statement_id, gross.toString(),
                (-appliedCredit).toString(), (gross - appliedCredit).toString()]
            );
          }
          statements.push({ statementId: statement.statement_id, state: statement.state === "open" ? "closed" : statement.state, currencyCode: group.currency_code });
        }
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.daily_settlement",
          resourceId: settlementDate
        }, tx);
        return { settlementDate, statements };
      }
    }).then(result => response.status(200).json(result))
      .catch(error => fail(response, error));
  });


  router.post("/commission/statements/:statementId/payment-submissions", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const statementId = request.params.statementId;
    if (typeof statementId !== "string" || !UUID.test(statementId)) {
      response.status(400).json({ error: "invalid_statement_id" }); return;
    }
    const body = bodyObject(request);
    const amountText = body?.amountMinorUnits;
    const currencyCode = body?.currencyCode;
    const paymentReference = body?.paymentReference;
    const evidenceNote = body?.evidenceNote;
    const idempotencyKey = body?.idempotencyKey;
    if (!body || Object.keys(body).some(key =>
      !["amountMinorUnits", "currencyCode", "paymentReference", "evidenceNote", "idempotencyKey"].includes(key)
    ) || typeof amountText !== "string" || !/^[1-9][0-9]{0,18}$/u.test(amountText) ||
      typeof currencyCode !== "string" || !/^[A-Z]{3}$/u.test(currencyCode) ||
      typeof idempotencyKey !== "string" || idempotencyKey.trim() !== idempotencyKey ||
      idempotencyKey.length < 1 || idempotencyKey.length > 200 || CONTROL.test(idempotencyKey) ||
      (paymentReference !== undefined && (typeof paymentReference !== "string" || paymentReference.length > 160 || CONTROL.test(paymentReference))) ||
      (evidenceNote !== undefined && (typeof evidenceNote !== "string" || evidenceNote.length > 1000 || CONTROL.test(evidenceNote)))) {
      response.status(400).json({ error: "invalid_payment_submission" }); return;
    }
    let amount: bigint;
    try { amount = BigInt(amountText); } catch { response.status(400).json({ error: "invalid_payment_submission" }); return; }
    if (amount > MAX_BIGINT) { response.status(422).json({ error: "payment_amount_out_of_range" }); return; }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`rinovyx-payment-submission:${tenantId}:${idempotencyKey}`]
        );
        const prior = await tx.query<{
          payment_submission_id: string; statement_id: string; amount_minor_units: string;
          currency_code: string; payment_reference: string | null; evidence_note: string | null;
          state: string; submitted_at: Date;
        }>(
          `SELECT payment_submission_id::text AS payment_submission_id,
                  statement_id::text AS statement_id, amount_minor_units::text AS amount_minor_units,
                  currency_code, payment_reference, evidence_note, state, submitted_at
             FROM rinovyx_settlement_payment_submissions
            WHERE tenant_id = $1 AND idempotency_key = $2
            FOR UPDATE`, [tenantId, idempotencyKey]
        );
        if (prior[0]) {
          const sameRequest = prior[0].statement_id === statementId &&
            BigInt(prior[0].amount_minor_units) === amount && prior[0].currency_code === currencyCode &&
            prior[0].payment_reference === (paymentReference ?? null) &&
            prior[0].evidence_note === (evidenceNote ?? null);
          return sameRequest
            ? { kind: "existing" as const, submission: prior[0] }
            : { kind: "idempotency_conflict" as const };
        }

        const settlementDateRows = await tx.query<{ settlement_date: string }>(
          `SELECT settlement_date::text AS settlement_date
             FROM rinovyx_daily_settlement_statements
            WHERE tenant_id = $1 AND statement_id = $2::uuid`,
          [tenantId, statementId]
        );
        if (!settlementDateRows[0]) return { kind: "not_found" as const };
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`rinovyx-settlement:${tenantId}:${settlementDateRows[0].settlement_date}`]
        );
        const rows = await tx.query<{
          statement_id: string; state: string; currency_code: string; amount_due_minor_units: string; disputed_amount_minor_units: string; verified_amount_minor_units: string;
        }>(
          `SELECT statement_id::text AS statement_id, state, currency_code,
                  amount_due_minor_units::text AS amount_due_minor_units,
                  disputed_amount_minor_units::text AS disputed_amount_minor_units,
                  COALESCE((
                    SELECT SUM(p.amount_minor_units)::text
                      FROM rinovyx_settlement_payment_submissions p
                     WHERE p.tenant_id = rinovyx_daily_settlement_statements.tenant_id
                       AND p.statement_id = rinovyx_daily_settlement_statements.statement_id
                       AND p.state = 'verified'
                  ), '0') AS verified_amount_minor_units
             FROM rinovyx_daily_settlement_statements
            WHERE tenant_id = $1 AND statement_id = $2::uuid
            FOR UPDATE`, [tenantId, statementId]
        );
        const statement = rows[0];
        if (!statement) return { kind: "not_found" as const };
        if (statement.state !== "closed" || statement.currency_code !== currencyCode ||
            (BigInt(statement.amount_due_minor_units) - BigInt(statement.disputed_amount_minor_units) - BigInt(statement.verified_amount_minor_units)) !== amount) {
          return { kind: "amount_or_statement_mismatch" as const };
        }
        const pending = await tx.query<{ payment_submission_id: string }>(
          `SELECT payment_submission_id::text AS payment_submission_id
             FROM rinovyx_settlement_payment_submissions
            WHERE tenant_id = $1 AND statement_id = $2::uuid AND state = 'submitted'
            LIMIT 1 FOR UPDATE`, [tenantId, statementId]
        );
        if (pending[0]) return { kind: "pending_exists" as const };
        const paymentSubmissionId = randomUUID();
        const inserted = await tx.query<{ payment_submission_id: string; state: string; submitted_at: Date }>(
          `INSERT INTO rinovyx_settlement_payment_submissions
             (payment_submission_id, tenant_id, statement_id, amount_minor_units,
              currency_code, payment_reference, evidence_note, idempotency_key,
              submitted_by_user_id, state)
           VALUES ($1::uuid, $2, $3::uuid, $4::bigint, $5, $6, $7, $8, $9::uuid, 'submitted')
           RETURNING payment_submission_id::text AS payment_submission_id, state, submitted_at`,
          [paymentSubmissionId, tenantId, statementId, amount.toString(), currencyCode,
            paymentReference ?? null, evidenceNote ?? null, idempotencyKey, principal.userId]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.payment_submission",
          resourceId: paymentSubmissionId
        }, tx);
        const submission = inserted[0];
        if (!submission) throw new Error("Payment submission insert returned no row.");
        return { kind: "created" as const, submission };
      }
    }).then(result => {
      if (result.kind === "not_found") { response.status(404).json({ error: "statement_not_found" }); return; }
      if (result.kind === "amount_or_statement_mismatch") { response.status(409).json({ error: "statement_amount_or_currency_mismatch" }); return; }
      if (result.kind === "pending_exists") { response.status(409).json({ error: "payment_submission_already_pending" }); return; }
      if (result.kind === "idempotency_conflict") { response.status(409).json({ error: "idempotency_key_reused_with_different_request" }); return; }
      if (result.kind !== "created" && result.kind !== "existing") {
        response.status(500).json({ error: "internal_error" }); return;
      }
      response.status(result.kind === "existing" ? 200 : 201).json({
        submission: result.submission,
        verificationRequired: result.submission.state === "submitted",
        idempotent: result.kind === "existing"
      });
    }).catch(error => fail(response, error));
  });

  router.post("/commission/payment-submissions/:paymentSubmissionId/verify", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const paymentSubmissionId = request.params.paymentSubmissionId;
    if (typeof paymentSubmissionId !== "string" || !UUID.test(paymentSubmissionId)) {
      response.status(400).json({ error: "invalid_payment_submission_id" }); return;
    }
    const body = bodyObject(request);
    if (!body || Object.keys(body).length !== 0) {
      response.status(400).json({ error: "verification_body_must_be_empty" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.payment.verify", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const settlementDateRows = await tx.query<{ settlement_date: string }>(
          `SELECT s.settlement_date::text AS settlement_date
             FROM rinovyx_settlement_payment_submissions p
             JOIN rinovyx_daily_settlement_statements s
               ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
            WHERE p.tenant_id = $1 AND p.payment_submission_id = $2::uuid`,
          [tenantId, paymentSubmissionId]
        );
        if (!settlementDateRows[0]) return { kind: "not_found" as const };
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`rinovyx-settlement:${tenantId}:${settlementDateRows[0].settlement_date}`]
        );
        const rows = await tx.query<{
          payment_submission_id: string; statement_id: string; amount_minor_units: string;
          currency_code: string; payment_state: string; submitted_by_user_id: string | null; statement_state: string;
          amount_due_minor_units: string; disputed_amount_minor_units: string; verified_amount_minor_units: string;
        }>(
          `SELECT p.payment_submission_id::text AS payment_submission_id,
                  p.statement_id::text AS statement_id,
                  p.amount_minor_units::text AS amount_minor_units,
                  p.currency_code, p.state AS payment_state,
                  p.submitted_by_user_id::text AS submitted_by_user_id,
                  s.state AS statement_state,
                  s.amount_due_minor_units::text AS amount_due_minor_units,
                  s.disputed_amount_minor_units::text AS disputed_amount_minor_units,
                  COALESCE((
                    SELECT SUM(v.amount_minor_units)::text
                      FROM rinovyx_settlement_payment_submissions v
                     WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                       AND v.state = 'verified'
                  ), '0') AS verified_amount_minor_units
             FROM rinovyx_settlement_payment_submissions p
             JOIN rinovyx_daily_settlement_statements s
               ON s.tenant_id = p.tenant_id AND s.statement_id = p.statement_id
            WHERE p.tenant_id = $1 AND p.payment_submission_id = $2::uuid
            FOR UPDATE OF p, s`, [tenantId, paymentSubmissionId]
        );
        const submission = rows[0];
        if (!submission) return { kind: "not_found" as const };
        if (submission.payment_state === "verified") {
          return { kind: "already_verified" as const, statementId: submission.statement_id };
        }
        if (submission.payment_state !== "submitted" ||
            !submission.submitted_by_user_id ||
            submission.submitted_by_user_id === principal.userId ||
            submission.statement_state !== "closed" ||
            BigInt(submission.amount_minor_units) !== (BigInt(submission.amount_due_minor_units) - BigInt(submission.disputed_amount_minor_units) - BigInt(submission.verified_amount_minor_units))) {
          return { kind: "not_verifiable" as const };
        }
        await tx.query(
          `UPDATE rinovyx_settlement_payment_submissions
              SET state = 'verified', verified_by_user_id = $3::uuid, verified_at = now()
            WHERE tenant_id = $1 AND payment_submission_id = $2::uuid AND state = 'submitted'`,
          [tenantId, paymentSubmissionId, principal.userId]
        );
        await tx.query(
          `UPDATE rinovyx_daily_settlement_statements s
              SET state = CASE
                    WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                      SELECT COALESCE(SUM(v.amount_minor_units), 0)
                        FROM rinovyx_settlement_payment_submissions v
                       WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                         AND v.state = 'verified'
                    ) THEN 'settled'
                    ELSE 'closed'
                  END,
                  settled_at = CASE
                    WHEN s.amount_due_minor_units - s.disputed_amount_minor_units <= (
                      SELECT COALESCE(SUM(v.amount_minor_units), 0)
                        FROM rinovyx_settlement_payment_submissions v
                       WHERE v.tenant_id = s.tenant_id AND v.statement_id = s.statement_id
                         AND v.state = 'verified'
                    ) THEN now()
                    ELSE NULL
                  END,
                  updated_at = now()
            WHERE s.tenant_id = $1 AND s.statement_id = $2::uuid AND s.state = 'closed'`,
          [tenantId, submission.statement_id]
        );
        await tx.query(
          `INSERT INTO rinovyx_financial_ledger
             (ledger_entry_id, tenant_id, entry_type, reference_id, currency_code,
              amount_minor_units, idempotency_key, metadata)
           VALUES ($1::uuid, $2, 'settlement_verified', $3::uuid, $4, $5::bigint,
                   $6, jsonb_build_object('paymentSubmissionId', $7::text, 'verifiedByUserId', $8::text))`,
          [randomUUID(), tenantId, submission.statement_id, submission.currency_code,
            (-BigInt(submission.amount_minor_units)).toString(),
            `settlement-verified:${submission.statement_id}:${paymentSubmissionId}`, paymentSubmissionId, principal.userId]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.payment_verification",
          resourceId: paymentSubmissionId
        }, tx);
        return { kind: "verified" as const, statementId: submission.statement_id };
      }
    }).then(result => {
      if (result.kind === "not_found") { response.status(404).json({ error: "payment_submission_not_found" }); return; }
      if (result.kind === "not_verifiable") { response.status(409).json({ error: "payment_submission_not_verifiable" }); return; }
      response.status(200).json({ verified: true, idempotent: result.kind === "already_verified", statementId: result.statementId });
    }).catch(error => fail(response, error));
  });


  router.post("/commission/payment-submissions/:paymentSubmissionId/reject", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const paymentSubmissionId = request.params.paymentSubmissionId;
    if (typeof paymentSubmissionId !== "string" || !UUID.test(paymentSubmissionId)) {
      response.status(400).json({ error: "invalid_payment_submission_id" }); return;
    }
    const body = bodyObject(request);
    const rejectionReason = body?.reason;
    if (!body || Object.keys(body).length !== 1 || typeof rejectionReason !== "string" ||
        !rejectionReason.trim() || rejectionReason.length > 500 || CONTROL.test(rejectionReason)) {
      response.status(400).json({ error: "invalid_rejection_reason" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const rows = await tx.query<{ payment_submission_id: string; state: string }>(
          `SELECT payment_submission_id::text AS payment_submission_id, state
             FROM rinovyx_settlement_payment_submissions
            WHERE tenant_id = $1 AND payment_submission_id = $2::uuid
            FOR UPDATE`, [tenantId, paymentSubmissionId]
        );
        const submission = rows[0];
        if (!submission) return { kind: "not_found" as const };
        if (submission.state === "rejected") return { kind: "already_rejected" as const };
        if (submission.state !== "submitted") return { kind: "not_rejectable" as const };
        await tx.query(
          `UPDATE rinovyx_settlement_payment_submissions
              SET state = 'rejected', rejection_reason = $3
            WHERE tenant_id = $1 AND payment_submission_id = $2::uuid AND state = 'submitted'`,
          [tenantId, paymentSubmissionId, rejectionReason.trim()]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.payment_rejection",
          resourceId: paymentSubmissionId
        }, tx);
        return { kind: "rejected" as const };
      }
    }).then(result => {
      if (result.kind === "not_found") { response.status(404).json({ error: "payment_submission_not_found" }); return; }
      if (result.kind === "not_rejectable") { response.status(409).json({ error: "payment_submission_not_rejectable" }); return; }
      response.status(200).json({ rejected: true, idempotent: result.kind === "already_rejected" });
    }).catch(error => fail(response, error));
  });

  return router;
}
