import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxDashboardRouter } from "../../src/api/rinovyx-dashboard-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";
const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function appWithPrincipal(pool: unknown = unusedPool) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-dashboard-api-test",
    userId
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(createRinovyxDashboardRouter(pool as never));
  return app;
}

function createDashboardPool(allowedTenantId = tenantId) {
  const statements: string[] = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      statements.push(sql);
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        const allowed = values?.[0] === allowedTenantId;
        return { rows: allowed ? [{
          membership_id: "00000000-0000-4000-8000-000000000020",
          role: "viewer", generation: 1, version: "1"
        }] : [], rowCount: allowed ? 1 : 0 };
      }
      if (sql.includes("SELECT timezone, currency_code, currency_minor_unit_exponent FROM tenants")) {
        return { rows: [{ timezone: "Europe/Berlin", currency_code: "EUR", currency_minor_unit_exponent: 2 }], rowCount: 1 };
      }
      if (sql.includes("AS active_leads")) {
        return { rows: [{ active_leads: 4, active_customers: 2, new_records_30d: 3 }], rowCount: 1 };
      }
      if (sql.includes("AS active_products")) {
        return { rows: [{ active_products: 5 }], rowCount: 1 };
      }
      if (sql.includes("AS draft_orders")) {
        return { rows: [{ draft_orders: 1, confirmed_orders: 2, fulfilled_orders: 3, cancelled_orders: 0 }], rowCount: 1 };
      }
      if (sql.includes("GROUP BY currency_code, currency_minor_unit_exponent")) {
        return { rows: [{ currency_code: "EUR", currency_minor_unit_exponent: 2, order_count: 5, total_minor_units: "12345" }], rowCount: 1 };
      }
      if (sql.includes("AS open_follow_ups")) {
        return { rows: [{ open_follow_ups: 2, overdue_follow_ups: 1, due_next_7_days: 1 }], rowCount: 1 };
      }
      if (sql.includes("SELECT order_id::text AS order_id")) {
        return { rows: [{
          order_id: "00000000-0000-4000-8000-000000000031",
          status: "confirmed", currency_code: "EUR",
          currency_minor_unit_exponent: 2, total_minor_units: "12345",
          created_at: new Date("2026-12-14T10:00:00.000Z")
        }], rowCount: 1 };
      }
      if (sql.includes("SELECT f.follow_up_id::text AS follow_up_id")) {
        return { rows: [{
          follow_up_id: "00000000-0000-4000-8000-000000000041",
          customer_id: "00000000-0000-4000-8000-000000000051",
          customer_name: "مشتری آزمایشی", title: "پیگیری سفارش",
          due_at: new Date("2026-12-16T10:00:00.000Z")
        }], rowCount: 1 };
      }
      if (sql.includes("AS leads_created_last_30_days")) {
        return { rows: [{ leads_created_last_30_days: 3, converted_from_last_30_days: 1 }], rowCount: 1 };
      }
      if (sql.includes("SELECT mc.campaign_id::text AS campaign_id")) {
        return { rows: [{
          campaign_id: "00000000-0000-4000-8000-000000000061",
          name: "کمپین آزمایشی", channel: "seller_social",
          lead_count: 3, converted_count: 1, conversion_rate_percent: "33.3"
        }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO security_audit_events")) {
        return { rows: [{ event_id: "00000000-0000-4000-8000-000000000071" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return {
    pool: {
      connect: async () => client,
      query: async (sql: string, values?: readonly unknown[]) => client.query(sql, values)
    },
    statements
  };
}

describe("RINOVYX Dashboard API boundary", () => {
  it("rejects unauthenticated dashboard reads", async () => {
    const app = express();
    app.use(createRinovyxDashboardRouter(unusedPool as never));
    const response = await request(app).get("/store/dashboard").query({ tenantId });
    expect(response.status).toBe(401);
  });

  it("rejects malformed tenant selectors before database access", async () => {
    const app = await appWithPrincipal();
    const missing = await request(app).get("/store/dashboard");
    const blank = await request(app).get("/store/dashboard").query({ tenantId: " " });
    const control = await request(app).get("/store/dashboard").query({ tenantId: "tenant\\u0000a" });
    expect(missing.status).toBe(400);
    expect(blank.status).toBe(400);
    expect(control.status).toBe(400);
    expect(missing.body).toEqual({ error: "invalid_tenant_selector" });
  });

  it("returns tenant-scoped report metrics to an authorized viewer and disables caching", async () => {
    const { pool, statements } = createDashboardPool();
    const app = await appWithPrincipal(pool);
    const response = await request(app).get(`/workspaces/${tenantId}/dashboard`);

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers.pragma).toBe("no-cache");
    expect(response.body.store).toMatchObject({
      timezone: "Europe/Berlin", currencyCode: "EUR", currencyMinorUnitExponent: 2
    });
    expect(response.body.customers).toEqual({
      activeLeads: 4, activeCustomers: 2, newRecordsLast30Days: 3
    });
    expect(response.body.products).toEqual({ activeProducts: 5 });
    expect(response.body.orders).toMatchObject({
      draft: 1, confirmed: 2, fulfilled: 3, cancelled: 0,
      recordedTotals: [{ currencyCode: "EUR", orderCount: 5, total: "123.45" }]
    });
    expect(response.body.acquisition).toMatchObject({
      cohortWindowDays: 30, leadsCreated: 3, convertedFromCohort: 1,
      conversionRatePercent: 33.3
    });
    expect(response.body.acquisition.campaigns[0]).toMatchObject({
      name: "کمپین آزمایشی", attributedLeads: 3, converted: 1,
      conversionRatePercent: 33.3
    });
    expect(response.body.followUps).toMatchObject({
      open: 2, overdue: 1, dueNext7Days: 1
    });
    expect(response.body.recentOrders[0]).toMatchObject({
      orderId: "00000000-0000-4000-8000-000000000031",
      currencyCode: "EUR", total: "123.45"
    });
    expect(statements.some(sql => sql.includes("FROM customers") && sql.includes("tenant_id = $1"))).toBe(true);
    expect(statements.some(sql => sql.includes("FROM orders WHERE tenant_id = $1"))).toBe(true);
    expect(statements.some(sql => sql.includes("FROM customer_follow_ups") && sql.includes("tenant_id = $1"))).toBe(true);
    expect(statements.some(sql => sql.includes("FROM marketing_campaigns mc") && sql.includes("mc.tenant_id = $1"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("does not read foreign-tenant dashboard metrics without current membership", async () => {
    const foreignTenantId = "00000000-0000-4000-8000-000000000099";
    const { pool, statements } = createDashboardPool(tenantId);
    const app = await appWithPrincipal(pool);
    const response = await request(app).get(`/workspaces/${foreignTenantId}/dashboard`);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(statements.some(sql => sql.includes("AS active_leads"))).toBe(false);
    expect(statements.some(sql => sql.includes("AS active_products"))).toBe(false);
    expect(statements.some(sql => sql.includes("AS draft_orders"))).toBe(false);
    expect(statements.some(sql => sql.includes("FROM marketing_campaigns mc"))).toBe(false);
    expect(statements.some(sql => sql === "ROLLBACK")).toBe(true);
  });
});
