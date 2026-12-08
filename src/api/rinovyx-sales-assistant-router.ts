import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  createRinovyxSalesReplySuggestion,
  type RinovyxSalesReplyTone
} from "../core/rinovyx-sales-assistant.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import { assertMerchantCommercialOperationsNotSuspended, MerchantServiceSuspendedError } from "./rinovyx-merchant-service-guard.js";

interface SalesContextRow {
  readonly store_name: string;
  readonly product_name: string;
  readonly product_description: string | null;
  readonly price_minor_units: string;
  readonly currency_code: string | null;
  readonly currency_minor_unit_exponent: number | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TONES = new Set<RinovyxSalesReplyTone>(["professional", "friendly", "concise"]);

function tenantSelector(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}

function formatPrice(minorUnits: string, exponent: number, currencyCode: string | null): string | null {
  if (!/^\d{1,18}$/u.test(minorUnits) || !Number.isInteger(exponent) || exponent < 0 || exponent > 3 ||
      !currencyCode || !/^[A-Z]{3}$/u.test(currencyCode)) return null;
  const value = BigInt(minorUnits);
  if (exponent === 0) return value.toString() + " " + currencyCode;
  const scale = 10n ** BigInt(exponent);
  const formatted = (value / scale).toString() + "." +
    (value % scale).toString().padStart(exponent, "0");
  return formatted + " " + currencyCode;
}

function fail(response: Response, error: unknown): void {
  if (error instanceof MerchantServiceSuspendedError) response.status(423).json({ error: "merchant_services_suspended" });
  else if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/** Seller-reviewed reply drafts. This route never sends messages or calls an external AI provider. */
export function createRinovyxSalesAssistantRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.post("/sales/assistant/reply-suggestion", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;

    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_sales_assistant_request" });
      return;
    }
    const input = body as Record<string, unknown>;
    const allowed = new Set(["productId", "customerMessage", "tone"]);
    const customerMessage = input.customerMessage === undefined ? null : input.customerMessage;
    const tone = input.tone === undefined ? "professional" : input.tone;
    if (Object.keys(input).some(key => !allowed.has(key)) ||
        typeof input.productId !== "string" || !UUID.test(input.productId) ||
        (customerMessage !== null && (typeof customerMessage !== "string" ||
          customerMessage.length > 1200 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(customerMessage))) ||
        typeof tone !== "string" || !TONES.has(tone as RinovyxSalesReplyTone)) {
      response.status(400).json({ error: "invalid_sales_assistant_fields" });
      return;
    }

    const productId = input.productId;
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "marketing.manage",
      audit: { sink: auditSink, correlationId },
      execute: async tx => {
        await assertMerchantCommercialOperationsNotSuspended(tx, tenantId);
        const rows = await tx.query<SalesContextRow>(
          `SELECT t.name AS store_name, p.name AS product_name, p.description AS product_description,
                  p.price_minor_units::text AS price_minor_units, t.currency_code,
                  t.currency_minor_unit_exponent
             FROM tenants t
             JOIN products p ON p.tenant_id = t.id
            WHERE t.id = $1 AND p.product_id = $2::uuid AND p.archived_at IS NULL`,
          [tenantId, productId]
        );
        const row = rows[0];
        if (!row) return null;
        const suggestion = createRinovyxSalesReplySuggestion({
          storeName: row.store_name,
          productName: row.product_name,
          productDescription: row.product_description,
          priceLabel: row.currency_minor_unit_exponent === null
            ? null
            : formatPrice(row.price_minor_units, row.currency_minor_unit_exponent, row.currency_code),
          customerMessage: customerMessage as string | null,
          tone: tone as RinovyxSalesReplyTone
        });
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "rinovyx.sales_reply_suggestion",
          resourceId: productId
        }, tx);
        return suggestion;
      }
    }).then(suggestion => {
      if (!suggestion) { response.status(404).json({ error: "active_product_not_found" }); return; }
      response.status(200).json({ suggestion });
    }).catch(error => fail(response, error));
  });

  return router;
}
