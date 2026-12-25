import { randomUUID } from "node:crypto";
import {
  RINOVYX_COMMISSION_POLICY_V11_TERMS,
  RINOVYX_COMMISSION_POLICY_V11_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V11_VERSION
} from "../core/rinovyx-commission-terms.js";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { RINOVYX_V1_COMMISSION_RATE_BPS } from "../core/rinovyx-commission-policy.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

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

/** V1 exposes only the immutable buyer-paid platform policy and its acceptance. */
export function createRinovyxCommissionRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }

  const router = Router();
  // Seller-paid commission assessments, receivables, statements and remittances
  // are retired. V1 finance uses buyer deposit declarations and platform refunds.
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
      (request.method === "GET" && (
        path === "/commission/statements" ||
        path === "/commission/receivables"
      ));
    if (!disabled) { next(); return; }
    if (!getAuthenticatedPrincipal(request)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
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
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        const policies = await transaction.query<{
          policy_version: string;
          title: string;
          terms_digest: string;
          effective_at: Date | string;
        }>(
          "SELECT policy_version, title, terms_digest, effective_at FROM rinovyx_commission_policy_versions WHERE policy_version = $1 AND effective_at <= now()",
          [RINOVYX_COMMISSION_POLICY_V11_VERSION]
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
      if (!result) {
        response.status(404).json({ error: "commission_policy_unavailable" });
        return;
      }
      if (result.policy.terms_digest !== RINOVYX_COMMISSION_POLICY_V11_TERMS_DIGEST ||
          result.rates.length !== 8 ||
          result.rates.some(item => item.rate_bps !== RINOVYX_V1_COMMISSION_RATE_BPS)) {
        response.status(409).json({ error: "commission_policy_terms_digest_mismatch" });
        return;
      }
      response.status(200).json({
        policy: {
          version: result.policy.policy_version,
          title: result.policy.title,
          termsDigest: result.policy.terms_digest,
          effectiveAt: result.policy.effective_at instanceof Date
            ? result.policy.effective_at.toISOString()
            : new Date(result.policy.effective_at).toISOString(),
          basis: "کارمزد رینوویکس از مبلغ مبنای کالای ثبت‌شده در snapshot تغییرناپذیر سفارش محاسبه می‌شود؛ مالیات و هزینه ارسال جداگانه در مبنا نیستند.",
          termsText: RINOVYX_COMMISSION_POLICY_V11_TERMS,
          rates: result.rates.map(item => ({
            categoryCode: item.category_code,
            ratePercent: item.rate_bps / 100
          })),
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
        body.policyVersion !== RINOVYX_COMMISSION_POLICY_V11_VERSION ||
        body.termsDigest !== RINOVYX_COMMISSION_POLICY_V11_TERMS_DIGEST ||
        typeof body.termsDigest !== "string" ||
        !/^[a-f0-9]{64}$/u.test(body.termsDigest) ||
        !UUID.test(principal.userId)) {
      response.status(400).json({ error: "invalid_commission_policy_acceptance" });
      return;
    }

    const policyVersion = body.policyVersion;
    const termsDigest = body.termsDigest;
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.settings.manage",
      audit: { sink: auditSink, correlationId },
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
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "tenant.commission_policy",
          resourceId: policyVersion
        }, transaction);
        return "accepted" as const;
      }
    }).then(result => {
      if (result === "policy_mismatch") response.status(409).json({ error: "commission_policy_changed" });
      else if (result === "already_accepted") response.status(200).json({ status: "already_accepted" });
      else response.status(201).json({ status: "accepted" });
    }).catch(error => fail(response, error));
  });

  return router;
}
