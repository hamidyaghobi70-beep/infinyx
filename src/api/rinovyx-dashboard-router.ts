import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";

interface CurrencyTotal {
  currency_code: string;
  currency_minor_unit_exponent: number;
  order_count: number;
  total_minor_units: string;
}
interface RecentOrder {
  order_id: string;
  status: "draft" | "confirmed" | "fulfilled" | "cancelled";
  currency_code: string;
  currency_minor_unit_exponent: number;
  total_minor_units: string;
  created_at: Date | string;
}
interface DueFollowUp {
  follow_up_id: string;
  customer_id: string;
  customer_name: string;
  title: string;
  due_at: Date | string;
}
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
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/**
 * Read-only operational snapshot. Recorded Order totals are not payment or revenue data.
 * All queries run under the authenticated tenant transaction and report.read permission.
 */
export function createRinovyxDashboardRouter(pool: Pool): Router {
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
      execute: async tx => {
        const [storeRows, customerRows, productRows, orderRows, currencyRows, followUpRows, recentOrderRows, dueRows] =
          await Promise.all([
            tx.query<{ timezone: string; currency_code: string | null; currency_minor_unit_exponent: number | null }>(
              "SELECT timezone, currency_code, currency_minor_unit_exponent FROM tenants WHERE id = $1",
              [tenantId]
            ),
            tx.query<{ active_leads: number; active_customers: number; new_records_30d: number }>(
              `SELECT
                 count(*) FILTER (WHERE record_type = 'lead')::int AS active_leads,
                 count(*) FILTER (WHERE record_type = 'customer')::int AS active_customers,
                 count(*) FILTER (WHERE created_at >= now() - interval '30 days')::int AS new_records_30d
               FROM customers WHERE tenant_id = $1 AND archived_at IS NULL`,
              [tenantId]
            ),
            tx.query<{ active_products: number }>(
              "SELECT count(*)::int AS active_products FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
              [tenantId]
            ),
            tx.query<{ draft_orders: number; confirmed_orders: number; fulfilled_orders: number; cancelled_orders: number }>(
              `SELECT
                 count(*) FILTER (WHERE status = 'draft')::int AS draft_orders,
                 count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed_orders,
                 count(*) FILTER (WHERE status = 'fulfilled')::int AS fulfilled_orders,
                 count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled_orders
               FROM orders WHERE tenant_id = $1`,
              [tenantId]
            ),
            tx.query<CurrencyTotal>(
              `SELECT currency_code, currency_minor_unit_exponent,
                      count(*)::int AS order_count,
                      sum(total_minor_units::numeric)::text AS total_minor_units
                 FROM orders
                WHERE tenant_id = $1 AND status IN ('confirmed', 'fulfilled')
                GROUP BY currency_code, currency_minor_unit_exponent
                ORDER BY currency_code`,
              [tenantId]
            ),
            tx.query<{ open_follow_ups: number; overdue_follow_ups: number; due_next_7_days: number }>(
              `SELECT
                 count(*)::int AS open_follow_ups,
                 count(*) FILTER (WHERE due_at < now())::int AS overdue_follow_ups,
                 count(*) FILTER (WHERE due_at >= now() AND due_at < now() + interval '7 days')::int AS due_next_7_days
               FROM customer_follow_ups WHERE tenant_id = $1 AND status = 'open'`,
              [tenantId]
            ),
            tx.query<RecentOrder>(
              `SELECT order_id::text AS order_id, status, currency_code, currency_minor_unit_exponent,
                      total_minor_units::text AS total_minor_units, created_at
                 FROM orders WHERE tenant_id = $1
                ORDER BY created_at DESC, order_id DESC LIMIT 8`,
              [tenantId]
            ),
            tx.query<DueFollowUp>(
              `SELECT f.follow_up_id::text AS follow_up_id, f.customer_id::text AS customer_id,
                      c.name AS customer_name, f.title, f.due_at
                 FROM customer_follow_ups f
                 JOIN customers c ON c.tenant_id = f.tenant_id AND c.customer_id = f.customer_id
                WHERE f.tenant_id = $1 AND f.status = 'open'
                ORDER BY f.due_at ASC, f.follow_up_id ASC LIMIT 8`,
              [tenantId]
            )
          ]);
        return {
          store: storeRows[0] ?? null,
          customers: customerRows[0] ?? { active_leads: 0, active_customers: 0, new_records_30d: 0 },
          products: productRows[0] ?? { active_products: 0 },
          orders: orderRows[0] ?? { draft_orders: 0, confirmed_orders: 0, fulfilled_orders: 0, cancelled_orders: 0 },
          currencyTotals: currencyRows,
          followUps: followUpRows[0] ?? { open_follow_ups: 0, overdue_follow_ups: 0, due_next_7_days: 0 },
          recentOrders: recentOrderRows,
          dueFollowUps: dueRows
        };
      }
    }).then(data => {
      if (!data.store) { response.status(404).json({ error: "store_not_found" }); return; }
      response.status(200).json({
        generatedAt: new Date().toISOString(),
        store: { timezone: data.store.timezone, currencyCode: data.store.currency_code,
          currencyMinorUnitExponent: data.store.currency_minor_unit_exponent },
        customers: { activeLeads: data.customers.active_leads, activeCustomers: data.customers.active_customers,
          newRecordsLast30Days: data.customers.new_records_30d },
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
