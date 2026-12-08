import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createRinovyxMarketingPlan, type RinovyxMarketingChannel } from "../core/rinovyx-marketing-agent.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

interface ProductContextRow {
  readonly store_name: string;
  readonly business_description: string | null;
  readonly website_url: string | null;
  readonly product_name: string;
  readonly product_description: string | null;
  readonly price_minor_units: string;
  readonly currency_code: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CHANNELS = new Set<RinovyxMarketingChannel>(["instagram", "website", "referral", "offline"]);

function tenantSelector(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}

function fail(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/** Tenant-protected, local-first campaign planning endpoint. It never publishes or spends. */
export function createRinovyxMarketingAgentRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.post("/marketing/agent/plan", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;

    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_marketing_agent_request" });
      return;
    }
    const input = body as Record<string, unknown>;
    if (Object.keys(input).some(key => !["productId", "channel"].includes(key)) ||
        typeof input.productId !== "string" || !UUID.test(input.productId) ||
        typeof input.channel !== "string" || !CHANNELS.has(input.channel as RinovyxMarketingChannel)) {
      response.status(400).json({ error: "invalid_marketing_agent_fields" });
      return;
    }

    const productId = input.productId as string;
    const channel = input.channel as RinovyxMarketingChannel;
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "marketing.manage",
      audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const rows = await tx.query<ProductContextRow>(
          "SELECT t.name AS store_name, t.business_description, t.website_url, " +
          "p.name AS product_name, p.description AS product_description, " +
          "p.price_minor_units::text AS price_minor_units, t.currency_code " +
          "FROM tenants t JOIN products p ON p.tenant_id = t.id " +
          "WHERE t.id = $1 AND p.product_id = $2::uuid AND p.archived_at IS NULL",
          [tenantId, productId]
        );
        const row = rows[0];
        if (!row) return null;
        const plan = createRinovyxMarketingPlan({
          storeName: row.store_name,
          businessDescription: row.business_description,
          websiteUrl: row.website_url,
          productName: row.product_name,
          productDescription: row.product_description,
          priceMinorUnits: row.price_minor_units,
          currencyCode: row.currency_code,
          channel
        });
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "rinovyx.marketing_agent_plan",
          resourceId: productId
        }, tx);
        return plan;
      }
    }).then(plan => {
      if (!plan) { response.status(404).json({ error: "active_product_not_found" }); return; }
      response.status(200).json({ plan });
    }).catch(error => fail(response, error));
  });

  return router;
}
