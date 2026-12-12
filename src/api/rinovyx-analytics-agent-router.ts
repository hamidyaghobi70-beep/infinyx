import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";

import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

interface StoreCurrencyRow { readonly currency_code: string | null; readonly currency_minor_unit_exponent: number | null; }
interface CustomerMetricsRow { readonly leads: string; readonly customers: string; }
interface OrderMetricsRow { readonly orders: string; readonly revenue_minor_units: string; }


interface AnalyticsMetrics {
  readonly leads: string;
  readonly customers: string;
  readonly orders: string;
  readonly revenueMinorUnits: string;
  readonly currencyCode: string;
}
function buildAnalyticsSummary(metrics: AnalyticsMetrics) {
  const count = /^(0|[1-9][0-9]{0,17})$/u;
  const money = /^(0|[1-9][0-9]{0,23})$/u;
  const currency = /^[A-Z]{3}$/u;
  if (!count.test(metrics.leads) || !count.test(metrics.customers) ||
      !count.test(metrics.orders) || !money.test(metrics.revenueMinorUnits) ||
      !currency.test(metrics.currencyCode)) throw new TypeError("Analytics metrics are invalid.");
  const leads = BigInt(metrics.leads);
  const customers = BigInt(metrics.customers);
  const orders = BigInt(metrics.orders);
  const revenue = BigInt(metrics.revenueMinorUnits);
  if (customers > leads) throw new RangeError("Customers cannot exceed attributed leads.");
  const ratio = (n: bigint, d: bigint): number | null => d === 0n ? null : Number((n * 10_000n) / d);
  const findings: string[] = [];
  if (leads === 0n) findings.push("برای ارزیابی جذب مشتری، هنوز سرنخ منتسب ثبت نشده است.");
  else if (customers === 0n) findings.push("سرنخ ثبت شده اما مشتری منتسب ثبت نشده؛ کیفیت سرنخ و پیگیری بررسی شود.");
  if (customers > 0n && orders === 0n) findings.push("مشتری ثبت شده اما سفارشی ثبت نشده؛ مسیر تبدیل و پیشنهاد فروش بررسی شود.");
  if (orders > 0n && revenue === 0n) findings.push("سفارش ثبت شده اما مبلغ فروش صفر است؛ داده مالی سفارش‌ها بررسی شود.");
  if (findings.length === 0) findings.push("داده‌های ورودی برای محاسبه اولیه قیف فروش معتبرند؛ نتیجه به همین داده‌های ثبت‌شده محدود است.");
  return {
    agent: "RINOVYX Smart Marketing Agent",
    capability: "analysis",
    version: "0.1.0",
    mode: "local_rules_no_external_ai",
    metrics: {
      ...metrics,
      leadToCustomerBasisPoints: ratio(customers, leads),
      customerToOrderBasisPoints: ratio(orders, customers),
      averageOrderValueMinorUnits: orders === 0n ? null : (revenue / orders).toString()
    },
    findings,
    safetyNotes: [
      "تحلیل فقط بر اساس اعداد ورودی انجام شده و صحت منبع داده را مستقلاً تأیید نمی‌کند.",
      "نرخ‌ها به‌صورت basis points گزارش می‌شوند؛ 10000 برابر 100 درصد است.",
      "هیچ تغییر مالی، پیام‌رسانی، تبلیغ یا اقدام خودکاری اجرا نشده است."
    ]
  };
}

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

/** Read-only analysis capability of the Smart Marketing Agent. No external provider or business mutations. */
export function createRinovyxAnalyticsAgentRouter(pool: Pool): Router {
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
        const summary = buildAnalyticsSummary({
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
