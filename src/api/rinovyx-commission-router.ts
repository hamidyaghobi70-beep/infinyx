import { randomUUID } from "node:crypto";
import { RINOVYX_COMMISSION_POLICY_V9_TERMS, RINOVYX_COMMISSION_POLICY_V9_TERMS_DIGEST, RINOVYX_COMMISSION_POLICY_V9_VERSION } from "../core/rinovyx-commission-terms.js";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { allocateRinovyxCategoryCommissionMinorUnits, calculateRinovyxCommissionMinorUnits, RINOVYX_V1_COMMISSION_RATE_BPS } from "../core/rinovyx-commission-policy.js";
import { isRinovyxCommissionOrderEligible } from "../core/rinovyx-commission-eligibility.js";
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
  readonly order_origin: string | null;
  readonly status: "draft" | "confirmed" | "fulfilled" | "cancelled";
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
  readonly total_minor_units: string;
  readonly financial_snapshot_id: string | null;
  readonly deposit_snapshot_id: string | null;
  readonly calculation_version: string | null;
  readonly fulfilled_at: Date | string | null;
  readonly buyer_received_at: Date | string | null;
}
interface AssessmentRow {
  readonly assessment_id: string;
  readonly order_id: string;
  readonly currency_code: string;
  readonly eligible_net_minor_units: string;
  readonly commission_basis_minor_units: string | null;
  readonly financial_snapshot_id: string | null;
  readonly calculation_version: string | null;
  readonly rate_bps: number | null;
  readonly commission_minor_units: string;
  readonly settlement_date: string;
  readonly state: string;
  readonly commission_calculation_version?: string | null;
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
 * Assessment requires a persisted seller-submitted payment receipt event.
 * Campaign attribution is optional: seller-originated storefront orders are
 * eligible on the same terms as marketing-attributed orders. Current order
 * schema has no separate tax/shipping fields, so legacy total_minor_units is
 * used only under its explicit legacy calculation version. No buyer funds are
 * held or transferred here.
 */
export function createRinovyxCommissionRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  // V1 recognizes the buyer-paid 7% as RINOVYX platform revenue immediately after authorized manual verification of actual receipt. Delivery and the two-hour buyer response window are operational only; the remaining 93% is paid directly to the seller.
  // Legacy seller-remittance, daily settlement and manual payment-review routes
  // must not create a second seller-paid commission obligation.
  router.use((request: Request, response: Response, next) => {
    const path = request.path;
    const disabled =
      (request.method === "POST" && (
        path === "/commission/rates" ||
        (path.startsWith("/commission/orders/") && path.endsWith("/assess")) ||
        path === "/commission/settlements/close" ||
        (path.startsWith("/commission/statements/") && path.endsWith("/payment-submissions")) ||
        (path.startsWith("/commission/payment-submissions/") &&
          (path.endsWith("/verify") || path.endsWith("/reject")))
      )) ||
      (request.method === "GET" && (path === "/commission/statements" || path === "/commission/receivables"));
    if (!disabled) { next(); return; }
    if (!getAuthenticatedPrincipal(request)) { response.status(401).json({ error: "unauthorized" }); return; }
    response.status(410).json({ error: "seller_commission_remittance_not_in_v1" });
  });
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);


  router.get("/commission/policy", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        const policies = await transaction.query<{
          policy_version: string; title: string; terms_digest: string; effective_at: Date | string;
        }>(
          "SELECT policy_version, title, terms_digest, effective_at FROM rinovyx_commission_policy_versions WHERE policy_version = $1 AND effective_at <= now()",
          [RINOVYX_COMMISSION_POLICY_V9_VERSION]
        );
        if (!policies[0]) return null;
        const rates = await transaction.query<{ category_code: string; rate_bps: number }>(
          "SELECT category_code, rate_bps FROM rinovyx_commission_category_rates WHERE policy_version = $1 ORDER BY category_code",
          [policies[0].policy_version]
        );
        const acceptances = await transaction.query<{ accepted_at: Date | string }>(
          "SELECT accepted_at FROM rinovyx_store_commission_policy_acceptances WHERE tenant_id = $1 AND policy_version = $2",
          [tenantId, policies[0].policy_version]
        );
        return { policy: policies[0], rates, acceptance: acceptances[0] ?? null };
      }
    }).then(result => {
      if (!result) { response.status(404).json({ error: "commission_policy_unavailable" }); return; }
      if (result.policy.terms_digest !== RINOVYX_COMMISSION_POLICY_V9_TERMS_DIGEST || result.rates.some(item => item.rate_bps !== RINOVYX_V1_COMMISSION_RATE_BPS)) {
        response.status(409).json({ error: "commission_policy_terms_digest_mismatch" }); return;
      }
      response.status(200).json({
        policy: {
          version: result.policy.policy_version,
          title: result.policy.title,
          termsDigest: result.policy.terms_digest,
          effectiveAt: result.policy.effective_at instanceof Date
            ? result.policy.effective_at.toISOString() : new Date(result.policy.effective_at).toISOString(),
          basis: "کمیسیون از قیمت ثبت‌شده کالا پیش از تخفیف فروشگاه محاسبه می‌شود؛ تخفیف فروشگاه نرخ یا مبلغ مبنای کمیسیون را کاهش نمی‌دهد. مالیات و هزینه ارسال جداگانه در مبنا نیستند.",
          termsText: RINOVYX_COMMISSION_POLICY_V9_TERMS,
          rates: result.rates.map(item => ({ categoryCode: item.category_code, ratePercent: item.rate_bps / 100 })),
          acceptedAt: result.acceptance === null ? null :
            result.acceptance.accepted_at instanceof Date
              ? result.acceptance.accepted_at.toISOString()
              : new Date(result.acceptance.accepted_at).toISOString()
        }
      });
    }).catch(error => fail(response, error));
  });

  router.post("/commission/policy/accept", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const body = bodyObject(request);
    if (!body || Object.keys(body).length !== 2 ||
        body.policyVersion !== RINOVYX_COMMISSION_POLICY_V9_VERSION ||
        body.termsDigest !== RINOVYX_COMMISSION_POLICY_V9_TERMS_DIGEST ||
        typeof body.termsDigest !== "string" || !/^[a-f0-9]{64}$/u.test(body.termsDigest) ||
        !UUID.test(principal.userId)) {
      response.status(400).json({ error: "invalid_commission_policy_acceptance" });
      return;
    }
    const policyVersion = body.policyVersion;
    const termsDigest = body.termsDigest;
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.settings.manage", audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const policies = await transaction.query<{ terms_digest: string }>(
          "SELECT terms_digest FROM rinovyx_commission_policy_versions WHERE policy_version = $1 AND effective_at <= now()",
          [policyVersion]
        );
        if (!policies[0] || policies[0].terms_digest !== termsDigest) return "policy_mismatch" as const;
        const existing = await transaction.query<{ acceptance_id: string }>(
          "SELECT acceptance_id::text AS acceptance_id FROM rinovyx_store_commission_policy_acceptances WHERE tenant_id = $1 AND policy_version = $2",
          [tenantId, policyVersion]
        );
        if (existing.length) return "already_accepted" as const;
        await transaction.query(
          `INSERT INTO rinovyx_store_commission_policy_acceptances
             (acceptance_id, tenant_id, policy_version, accepted_by_user_id, presented_terms_digest)
           VALUES ($1::uuid, $2, $3, $4::uuid, $5)`,
          [randomUUID(), tenantId, policyVersion, principal.userId, termsDigest]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "tenant.commission_policy", resourceId: policyVersion
        }, transaction);
        return "accepted" as const;
      }
    }).then(result => {
      if (result === "policy_mismatch") response.status(409).json({ error: "commission_policy_changed" });
      else if (result === "already_accepted") response.status(200).json({ status: "already_accepted" });
      else response.status(201).json({ status: "accepted" });
    }).catch(error => fail(response, error));
  });

  // Merchant self-service rate changes remain disabled. Sellers can view the
  // Founder-approved immutable pilot schedule and record explicit acceptance.
  router.post("/commission/rates", (_request: Request, response: Response): void => {
    response.status(404).json({ error: "commission_rate_operation_not_available" });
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
                EXISTS(
                  SELECT 1 FROM rinovyx_settlement_payment_submissions p
                   WHERE p.tenant_id = rinovyx_daily_settlement_statements.tenant_id
                     AND p.statement_id = rinovyx_daily_settlement_statements.statement_id
                     AND p.state = 'submitted'
                ) AS has_pending_payment_submission,
                state, closed_at, settled_at
           FROM rinovyx_daily_settlement_statements
          WHERE tenant_id = $1
          ORDER BY settlement_date DESC, currency_code ASC
          LIMIT 90`, [tenantId]
      )
    }).then(statements => response.status(200).json({ statements }))
      .catch(error => fail(response, error));
  });

  // Read-only per-sale commission receivables. The 24-hour deadline is
  // derived from the immutable database timestamp of the seller's payment
  // attestation. Passing the deadline is a review/collection trigger only:
  // it does not prove non-payment and never causes automatic suspension.
  router.get("/commission/receivables", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => tx.query(
        `SELECT assessment.assessment_id::text AS assessment_id,
                assessment.order_id::text AS order_id,
                assessment.commission_minor_units::text AS commission_minor_units,
                assessment.currency_code,
                assessment.currency_minor_unit_exponent,
                assessment.rate_bps,
                assessment.state,
                receipt.received_at AS seller_receipt_recorded_at,
                receipt.received_at + interval '24 hours' AS due_at
           FROM rinovyx_commission_assessments assessment
           JOIN rinovyx_order_payment_receipts receipt
             ON receipt.tenant_id = assessment.tenant_id
            AND receipt.order_id = assessment.order_id
          WHERE assessment.tenant_id = $1
          ORDER BY due_at DESC, assessment.assessment_id DESC
          LIMIT 100`, [tenantId]
      )
    }).then(receivables => response.status(200).json({ receivables }))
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
    if (!body || Object.keys(body).length !== 0) {
      response.status(400).json({ error: "payment_receipt_event_required" }); return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "commission.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const orders = await tx.query<OrderAssessmentRow>(
          `SELECT orders.order_id::text AS order_id, orders.campaign_id::text AS campaign_id, orders.order_origin, orders.status,
                  orders.currency_code, orders.currency_minor_unit_exponent,
                  orders.total_minor_units::text AS total_minor_units,
                  snapshot.snapshot_id::text AS financial_snapshot_id,
                  deposit_snapshot.snapshot_id::text AS deposit_snapshot_id,
                  snapshot.calculation_version, orders.fulfilled_at, orders.buyer_received_at
             FROM orders
             LEFT JOIN rinovyx_order_financial_snapshots AS snapshot
               ON snapshot.tenant_id = orders.tenant_id AND snapshot.order_id = orders.order_id
             LEFT JOIN rinovyx_deposit_order_snapshots AS deposit_snapshot
               ON deposit_snapshot.tenant_id = orders.tenant_id AND deposit_snapshot.order_id = orders.order_id
            WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid
            FOR UPDATE OF orders`, [tenantId, orderId]
        );
        const order = orders[0];
        if (!order) return { kind: "not_found" as const };
        if (order.deposit_snapshot_id) return { kind: "deposit_share_already_collected" as const };
        if (!isRinovyxCommissionOrderEligible({
          status: order.status,
          campaignId: order.campaign_id,
          fulfilledAt: order.fulfilled_at,
          financialSnapshotId: order.financial_snapshot_id,
          calculationVersion: order.calculation_version,
          orderOrigin: order.order_origin,
          buyerReceivedAt: order.buyer_received_at
        })) {
          return { kind: "not_eligible" as const };
        }

        const existing = await tx.query<AssessmentRow>(
          `SELECT assessment_id::text AS assessment_id, order_id::text AS order_id,
                  currency_code, eligible_net_minor_units::text AS eligible_net_minor_units,
                  commission_basis_minor_units::text AS commission_basis_minor_units,
                  financial_snapshot_id::text AS financial_snapshot_id, calculation_version,
                  rate_bps, commission_minor_units::text AS commission_minor_units,
                  settlement_date::text AS settlement_date, state
             FROM rinovyx_commission_assessments
            WHERE tenant_id = $1 AND order_id = $2::uuid`, [tenantId, orderId]
        );
        if (existing[0]) return { kind: "existing" as const, assessment: existing[0] };

        const paymentReceipts = await tx.query<{
          receipt_id: string; financial_snapshot_id: string | null; calculation_version: string | null;
          amount_minor_units: string; currency_code: string;
        }>(
          `SELECT receipt_id::text AS receipt_id,
                  financial_snapshot_id::text AS financial_snapshot_id, calculation_version,
                  amount_minor_units::text AS amount_minor_units, currency_code
             FROM rinovyx_order_payment_receipts
            WHERE tenant_id = $1 AND order_id = $2::uuid`, [tenantId, orderId]
        );
        const receipt = paymentReceipts[0];
        if (!receipt) return { kind: "payment_receipt_required" as const };
        if (order.calculation_version !== "legacy-subtotal-only-v1" &&
            (receipt.financial_snapshot_id !== order.financial_snapshot_id ||
             receipt.calculation_version !== order.calculation_version)) {
          return { kind: "payment_receipt_required" as const };
        }
        if (receipt.amount_minor_units === "0" || receipt.currency_code !== order.currency_code) {
          return { kind: "payment_receipt_required" as const };
        }

        let eligible: bigint;
        let eligibleNet: bigint;
        let commission: bigint;
        let commissionRateBps: number | null;
        let categoryItems: Array<{
          order_item_id: string;
          category_code: string;
          commission_rate_bps: number;
          commission_policy_version: string;
          eligible_net_minor_units: string;
          commission_basis_minor_units: string;
          commission_minor_units: string;
        }> = [];

        if (order.order_origin === "storefront") {
          if (!order.financial_snapshot_id || !order.calculation_version) {
            return { kind: "financial_evidence_incomplete" as const };
          }
          const items = await tx.query<{
            order_item_id: string;
            category_code: string | null;
            commission_rate_bps: number | null;
            commission_policy_version: string | null;
            eligible_net_minor_units: string | null;
            commission_basis_minor_units: string | null;
            allocation_calculation_version: string | null;
          }>(
            `SELECT i.order_item_id::text AS order_item_id, i.category_code,
                    i.commission_rate_bps, i.commission_policy_version,
                    allocation.net_merchandise_minor_units::text AS eligible_net_minor_units,
                    CASE WHEN i.commission_policy_version IN ('pilot-2026-12-v2', 'pilot-2026-12-v3')
                      THEN allocation.gross_minor_units
                      ELSE allocation.net_merchandise_minor_units END::text AS commission_basis_minor_units,
                    allocation.calculation_version AS allocation_calculation_version
               FROM order_items i
               LEFT JOIN rinovyx_order_financial_item_allocations allocation
                 ON allocation.tenant_id = i.tenant_id
                AND allocation.order_id = i.order_id
                AND allocation.order_item_id = i.order_item_id
                AND allocation.snapshot_id = $3::uuid
              WHERE i.tenant_id = $1 AND i.order_id = $2::uuid
              ORDER BY i.created_at ASC, i.order_item_id ASC`,
            [tenantId, orderId, order.financial_snapshot_id]
          );
          if (!items.length || items.some(item =>
            !item.category_code || item.commission_rate_bps === null ||
            !item.commission_policy_version || item.eligible_net_minor_units === null ||
            item.commission_basis_minor_units === null ||
            item.allocation_calculation_version !== order.calculation_version
          )) return { kind: "financial_evidence_incomplete" as const };

          const policyVersions = [...new Set(items.map(item => item.commission_policy_version!))];
          const acceptedPolicies = await tx.query<{ policy_version: string }>(
            `SELECT policy_version FROM rinovyx_store_commission_policy_acceptances
              WHERE tenant_id = $1 AND policy_version = ANY($2::text[])`,
            [tenantId, policyVersions]
          );
          if (acceptedPolicies.length !== policyVersions.length) {
            return { kind: "policy_acceptance_required" as const };
          }
          if (items.some(item => item.commission_policy_version!.startsWith("rinovyx-flat-7-percent-") && item.commission_rate_bps !== RINOVYX_V1_COMMISSION_RATE_BPS)) {
            return { kind: "commission_policy_rate_mismatch" as const };
          }
          const categoryAllocation = allocateRinovyxCategoryCommissionMinorUnits(items.map(item => ({
            itemId: item.order_item_id,
            commissionBasisMinorUnits: BigInt(item.commission_basis_minor_units!),
            rateBps: item.commission_policy_version!.startsWith("rinovyx-flat-7-percent-") ? RINOVYX_V1_COMMISSION_RATE_BPS : item.commission_rate_bps!
          })));
          categoryItems = items.map(item => ({
            order_item_id: item.order_item_id,
            category_code: item.category_code!,
            commission_rate_bps: item.commission_rate_bps!,
            commission_policy_version: item.commission_policy_version!,
            eligible_net_minor_units: item.eligible_net_minor_units!,
            commission_basis_minor_units: item.commission_basis_minor_units!,
            commission_minor_units: categoryAllocation.items.find(result => result.itemId === item.order_item_id)!.commissionMinorUnits.toString()
          }));
          eligible = categoryAllocation.commissionBasisMinorUnits;
          eligibleNet = items.reduce((total, item) => total + BigInt(item.eligible_net_minor_units!), 0n);
          commission = categoryAllocation.commissionMinorUnits;
          const distinctRates = [...new Set(categoryItems.map(item => item.commission_rate_bps))];
          commissionRateBps = distinctRates.length === 1 ? distinctRates[0]! : null;
        } else {
          const rateRows = await tx.query<{ rate_bps: number }>(
            `SELECT rate_bps
               FROM rinovyx_store_commission_rate_rules
              WHERE tenant_id = $1 AND effective_at <= now()
              ORDER BY version DESC
              LIMIT 1`, [tenantId]
          );
          const legacyRate = rateRows[0]?.rate_bps;
          if (legacyRate === undefined) return { kind: "rate_not_configured" as const };
          commissionRateBps = legacyRate;
          if (order.calculation_version === "legacy-subtotal-only-v1") {
            eligible = BigInt(order.total_minor_units);
          } else {
            const allocations = await tx.query<{ item_count: string; commission_basis_minor_units: string }>(
              `SELECT count(*)::text AS item_count,
                      COALESCE(sum(net_merchandise_minor_units::numeric), 0)::text AS commission_basis_minor_units
                 FROM rinovyx_order_financial_item_allocations
                WHERE tenant_id = $1 AND order_id = $2::uuid AND snapshot_id = $3::uuid
                  AND calculation_version = $4`,
              [tenantId, orderId, order.financial_snapshot_id, order.calculation_version]
            );
            const itemCounts = await tx.query<{ item_count: string }>(
              `SELECT count(*)::text AS item_count
                 FROM order_items WHERE tenant_id = $1 AND order_id = $2::uuid`,
              [tenantId, orderId]
            );
            if (!allocations[0] || allocations[0].item_count !== itemCounts[0]?.item_count ||
                BigInt(allocations[0].item_count) < 1n) {
              return { kind: "financial_evidence_incomplete" as const };
            }
            eligible = BigInt(allocations[0].commission_basis_minor_units);
          }
          eligibleNet = eligible;
          commission = calculateRinovyxCommissionMinorUnits(eligible, legacyRate);
        }
        if (eligible <= 0n || commission <= 0n) return { kind: "not_eligible" as const };
        if (eligible > MAX_BIGINT || commission > MAX_BIGINT) {
          return { kind: "amount_out_of_range" as const };
        }
        const fulfilledAt = order.fulfilled_at;
        if (fulfilledAt === null) return { kind: "not_eligible" as const };
        const settlementDate = getRinovyxSettlementDate(
          fulfilledAt instanceof Date ? fulfilledAt : new Date(fulfilledAt)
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
        if (order.order_origin === "storefront") {
          for (const item of categoryItems) {
            const itemCommission = BigInt(item.commission_minor_units);
            await tx.query(
              `INSERT INTO rinovyx_commission_assessment_items
                 (assessment_item_id, tenant_id, assessment_id, order_id, order_item_id,
                  financial_snapshot_id, calculation_version, commission_calculation_version,
                  category_code, commission_rate_bps, commission_policy_version,
                  eligible_net_minor_units, commission_basis_minor_units, commission_numerator, commission_minor_units)
               VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7,
                       'category-commission-v1', $8, $9, $10, $11::bigint, $12::bigint,
                       $13::numeric, $14::bigint)`,
              [
                randomUUID(), tenantId, assessmentId, orderId, item.order_item_id,
                order.financial_snapshot_id, order.calculation_version,
                item.category_code, item.commission_rate_bps, item.commission_policy_version,
                item.eligible_net_minor_units, item.commission_basis_minor_units,
                (BigInt(item.commission_basis_minor_units) * BigInt(item.commission_rate_bps)).toString(),
                itemCommission.toString()
              ]
            );
          }
        }
        const inserted = await tx.query<AssessmentRow>(
          `INSERT INTO rinovyx_commission_assessments
             (assessment_id, tenant_id, order_id, campaign_id, currency_code,
              currency_minor_unit_exponent, eligible_net_minor_units, commission_basis_minor_units, rate_bps,
              commission_minor_units, settlement_date, state,
              financial_snapshot_id, calculation_version, commission_calculation_version)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7::bigint, $8::bigint, $9, $10::bigint, $11::date, 'payable', $12::uuid, $13, $14)
           ON CONFLICT (tenant_id, order_id) DO NOTHING
           RETURNING assessment_id::text AS assessment_id, order_id::text AS order_id,
                     currency_code, eligible_net_minor_units::text AS eligible_net_minor_units,
                     commission_basis_minor_units::text AS commission_basis_minor_units,
                     financial_snapshot_id::text AS financial_snapshot_id, calculation_version,
                     rate_bps, commission_minor_units::text AS commission_minor_units,
                     settlement_date::text AS settlement_date, state`,
          [assessmentId, tenantId, orderId, order.campaign_id, order.currency_code,
            order.currency_minor_unit_exponent, eligibleNet.toString(), eligible.toString(),
            commissionRateBps, commission.toString(), settlementDate,
            order.financial_snapshot_id, order.calculation_version,
            order.order_origin === "storefront" ? "category-commission-v1" : null]
        );
        if (!inserted[0]) {
          const raced = await tx.query<AssessmentRow>(
            `SELECT assessment_id::text AS assessment_id, order_id::text AS order_id,
                    currency_code, eligible_net_minor_units::text AS eligible_net_minor_units,
                    commission_basis_minor_units::text AS commission_basis_minor_units,
                    financial_snapshot_id::text AS financial_snapshot_id, calculation_version,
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
      if (result.kind === "deposit_share_already_collected") { response.status(409).json({ error: "deposit_share_already_collected" }); return; }
      if (result.kind === "not_eligible") { response.status(409).json({ error: "order_not_eligible_for_commission" }); return; }
      if (result.kind === "payment_receipt_required") { response.status(409).json({ error: "payment_receipt_required" }); return; }
      if (result.kind === "financial_evidence_incomplete") { response.status(409).json({ error: "financial_evidence_incomplete" }); return; }
      if (result.kind === "policy_acceptance_required") { response.status(409).json({ error: "commission_policy_acceptance_required" }); return; }
      if (result.kind === "rate_not_configured") { response.status(409).json({ error: "commission_rate_not_configured" }); return; }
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

  // Legacy tenant-facing verification/rejection is intentionally disabled.
  // Store membership is never sufficient authority to confirm RINOVYX bank receipt.
  // Platform-only finance routes are a separate security boundary and are not
  // mounted until the platform transaction/RLS boundary is implemented.
  router.post("/commission/payment-submissions/:paymentSubmissionId/verify", (_request: Request, response: Response): void => {
    response.status(404).json({ error: "payment_operation_not_available" });
  });

  router.post("/commission/payment-submissions/:paymentSubmissionId/reject", (_request: Request, response: Response): void => {
    response.status(404).json({ error: "payment_operation_not_available" });
  });

  return router;
}
