import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { RinovyxDashboardReadCapabilityUnavailableError, type RinovyxDashboardReadCapabilityPort } from "../core/rinovyx-dashboard-read-capability.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function tenantSelector(request: Request, response: Response): string | null {
  const value = request.params.tenantId ?? request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}
function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
function amount(value: string, exponent: number): string {
  const minor = BigInt(value);
  if (exponent === 0) return minor.toString();
  const scale = 10n ** BigInt(exponent);
  return `${minor / scale}.${(minor % scale).toString().padStart(exponent, "0")}`;
}
function fail(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError || error instanceof RinovyxDashboardReadCapabilityUnavailableError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/**
 * Read-only operational snapshot. Recorded Order totals are not payment or revenue data.
 * All queries run under the authenticated tenant transaction and report.read permission.
 */
export function createRinovyxDashboardRouter(pool: Pool, dashboardReadCapability?: RinovyxDashboardReadCapabilityPort): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  const dashboardHandler = (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;

    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "report.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => {
        if (!dashboardReadCapability) throw new RinovyxDashboardReadCapabilityUnavailableError();
        return dashboardReadCapability.readSnapshot(tx, principal);
      }
    }).then(data => {
      if (!data.store) { response.status(404).json({ error: "store_not_found" }); return; }
      response.status(200).json({
        generatedAt: new Date().toISOString(),
        store: { timezone: data.store.timezone, currencyCode: data.store.currency_code,
          currencyMinorUnitExponent: data.store.currency_minor_unit_exponent },
        customers: { activeLeads: data.customers.active_leads, activeCustomers: data.customers.active_customers,
          newRecordsLast30Days: data.customers.new_records_30d },
        acquisition: {
          cohortWindowDays: 30,
          leadsCreated: data.leadCohort.leads_created_last_30_days,
          convertedFromCohort: data.leadCohort.converted_from_last_30_days,
          conversionRatePercent: data.leadCohort.leads_created_last_30_days === 0 ? 0 :
            Math.round(1000 * data.leadCohort.converted_from_last_30_days / data.leadCohort.leads_created_last_30_days) / 10,
          campaigns: data.campaignFunnel.map(row => ({
            campaignId: row.campaign_id, name: row.name, channel: row.channel,
            attributedLeads: row.lead_count, converted: row.converted_count,
            conversionRatePercent: Number(row.conversion_rate_percent)
          }))
        },
        products: { activeProducts: data.products.active_products },
        orders: { draft: data.orders.draft_orders, confirmed: data.orders.confirmed_orders,
          fulfilled: data.orders.fulfilled_orders, cancelled: data.orders.cancelled_orders,
          recordedTotals: data.currencyTotals.map(row => ({
            currencyCode: row.currency_code, orderCount: row.order_count,
            total: amount(row.total_minor_units, row.currency_minor_unit_exponent)
          })) },
        followUps: { open: data.followUps.open_follow_ups, overdue: data.followUps.overdue_follow_ups,
          dueNext7Days: data.followUps.due_next_7_days,
          upcoming: data.dueFollowUps.map(row => ({ followUpId: row.follow_up_id,
            customerId: row.customer_id, customerName: row.customer_name,
            title: row.title, dueAt: iso(row.due_at) })) },
        recentOrders: data.recentOrders.map(row => ({ orderId: row.order_id, status: row.status,
          currencyCode: row.currency_code,
          total: amount(row.total_minor_units, row.currency_minor_unit_exponent),
          createdAt: iso(row.created_at) }))
      });
    }).catch(error => fail(response, error));
  };
  router.get("/workspaces/:tenantId/dashboard", dashboardHandler);
  // Retain the internal legacy route for existing non-browser integrations.
  router.get("/store/dashboard", dashboardHandler);
  return router;
}
