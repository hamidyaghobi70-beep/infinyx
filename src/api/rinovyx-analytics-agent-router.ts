import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";

import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import {
  RinovyxMarketingAnalyticsCapabilityUnavailableError,
  type RinovyxMarketingAnalyticsCapabilityPort
} from "../core/rinovyx-marketing-analytics-capability.js";

interface StoreCurrencyRow { readonly currency_code: string | null; readonly currency_minor_unit_exponent: number | null; }
interface CustomerMetricsRow { readonly leads: string; readonly customers: string; }
interface OrderMetricsRow { readonly orders: string; readonly revenue_minor_units: string; }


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
  else if (error instanceof RinovyxMarketingAnalyticsCapabilityUnavailableError) response.status(503).json({ error: "analytics_capability_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/** Read-only analysis capability of the Smart Marketing Agent. No external provider or business mutations. */
export function createRinovyxAnalyticsAgentRouter(
  pool: Pool,
  analyticsCapability?: RinovyxMarketingAnalyticsCapabilityPort
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/marketing/agent/analysis/summary", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    if (!analyticsCapability) {
      response.status(503).json({ error: "analytics_capability_unavailable" });
      return;
    }
    const correlationId = randomUUID();

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "report.read",
      audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const stores = await tx.query<StoreCurrencyRow>(
          "SELECT currency_code, currency_minor_unit_exponent FROM tenants WHERE id = $1",
          [tenantId]
        );
        const store = stores[0];
        if (!store) return null;
        const customers = await tx.query<CustomerMetricsRow>(
          `SELECT
             count(*) FILTER (
               WHERE created_at >= now() - interval '30 days'
                 AND (record_type = 'lead' OR converted_at IS NOT NULL)
             )::text AS leads,
             count(*) FILTER (
               WHERE created_at >= now() - interval '30 days'
                 AND converted_at IS NOT NULL
             )::text AS customers
           FROM customers
           WHERE tenant_id = $1 AND archived_at IS NULL`,
          [tenantId]
        );
        const orders = await tx.query<OrderMetricsRow>(
          `SELECT count(*)::text AS orders,
                  COALESCE(sum(total_minor_units::numeric), 0)::text AS revenue_minor_units
             FROM orders o
             JOIN customers c
               ON c.tenant_id = o.tenant_id
              AND c.customer_id = o.customer_id
            WHERE o.tenant_id = $1
              AND o.currency_code = $2
              AND o.status IN ('confirmed', 'fulfilled')
              AND o.created_at >= now() - interval '30 days'
              AND c.created_at >= now() - interval '30 days'
              AND c.converted_at IS NOT NULL
              AND o.created_at >= c.converted_at`,
          [tenantId, store.currency_code]
        );
        const customerMetrics = customers[0] ?? { leads: "0", customers: "0" };
        const orderMetrics = orders[0] ?? { orders: "0", revenue_minor_units: "0" };
        const summary = analyticsCapability.analyze({
            leads: customerMetrics.leads,
            customers: customerMetrics.customers,
            orders: orderMetrics.orders,
            revenueMinorUnits: orderMetrics.revenue_minor_units,
            currencyCode: store.currency_code ?? "XXX"
        });
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "rinovyx.analytics_agent_summary"
        }, tx);
        return {
          summary,
          currencyConfigured: Boolean(store.currency_code),
          currencyMinorUnitExponent: store.currency_minor_unit_exponent
        };
      }
    }).then(result => {
      if (!result) { response.status(404).json({ error: "store_not_found" }); return; }
      response.status(200).json({
        windowDays: 30,
        summary: result.summary,
        currencyMinorUnitExponent: result.currencyMinorUnitExponent,
        limitations: [
          "گزارش فقط داده‌های ثبت‌شده ۳۰ روز اخیر را بررسی می‌کند.",
          "مبلغ سفارش‌ها مبلغ ثبت‌شده سفارش‌های تأیید یا تکمیل‌شده است؛ اثبات پرداخت، درآمد شناسایی‌شده یا سود نیست.",
          "مبالغ فقط در ارز پایه فروشگاه محاسبه می‌شوند؛ سفارش‌های سایر ارزها در این جمع لحاظ نشده‌اند.",
          "نسبت سفارش به مشتری از تعداد سفارش‌ها تقسیم بر مشتریان تبدیل‌شده به دست می‌آید؛ سفارش تکراری می‌تواند نسبت را از ۱۰۰ درصد بالاتر ببرد و این شاخص تعداد خریداران یکتا نیست.",
          ...(result.currencyConfigured ? [] : ["ارز پایه برای فروشگاه ثبت نشده است؛ مبلغ سفارش در این گزارش صفر/نامشخص باقی می‌ماند."])
        ]
      });
    }).catch(error => fail(response, error));
  });

  return router;
}
