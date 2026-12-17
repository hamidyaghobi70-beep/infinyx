import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxMarketingAnalyticsCapability } from "../../src/core/rinovyx-marketing-analytics-capability.js";
import type { RinovyxMarketingAnalyticsCapabilityPort } from "../../src/core/rinovyx-marketing-analytics-capability.js";
import { createRinovyxAnalyticsAgentRouter } from "../../src/api/rinovyx-analytics-agent-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";

function createAnalyticsPool(role: "owner" | "manager" | "viewer" = "manager", allowedTenantId = tenantId) {
  const statements: string[] = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      statements.push(sql);
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        const allowed = values?.[0] === allowedTenantId;
        return { rows: allowed ? [{
          membership_id: "00000000-0000-4000-8000-000000000020",
          role, generation: 1, version: "1"
        }] : [], rowCount: allowed ? 1 : 0 };
      }
      if (sql.includes("SELECT currency_code, currency_minor_unit_exponent FROM tenants")) {
        return { rows: [{ currency_code: "IRR", currency_minor_unit_exponent: 0 }], rowCount: 1 };
      }
      if (sql.includes("FROM customers") && sql.includes("converted_at")) {
        return { rows: [{ leads: "12", customers: "3" }], rowCount: 1 };
      }
      if (sql.includes("FROM orders") && sql.includes("total_minor_units")) {
        return { rows: [{ orders: "2", revenue_minor_units: "4500000" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO security_audit_events")) {
        return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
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

async function createApp(pool: unknown, authenticated = true, withCapability = true) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-analytics-agent-test",
    userId
  });
  const app = express();
  if (authenticated) app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  let analyticsCapability: RinovyxMarketingAnalyticsCapabilityPort | undefined;
  if (withCapability) {
    const core = new CoreEngine();
    core.register({ id: "rinovyx-marketing-growth", version: "1.0.0" });
    const capability = createRinovyxMarketingAnalyticsCapability();
    core.register(capability.module);
    await core.initialize();
    await core.start();
    analyticsCapability = capability.port;
  }
  app.use(createRinovyxAnalyticsAgentRouter(pool as never, analyticsCapability));
  return app;
}

describe("RINOVYX analytics agent API boundary", () => {
  it("fails closed before database access when the Core capability is absent", async () => {
    const app = await createApp({
      connect: async () => { throw new Error("must not connect"); },
      query: async () => { throw new Error("must not query"); }
    }, true, false);
    const response = await request(app).get("/marketing/agent/analysis/summary").query({ tenantId });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "analytics_capability_unavailable" });
  });

  it("rejects unauthenticated requests before database access", async () => {
    const app = await createApp({
      connect: async () => { throw new Error("must not connect"); },
      query: async () => { throw new Error("must not query"); }
    }, false);
    const response = await request(app).get("/marketing/agent/analysis/summary").query({ tenantId });
    expect(response.status).toBe(401);
  });

  it("returns a deterministic 30-day summary for an authorized viewer without business writes", async () => {
    const { pool, statements } = createAnalyticsPool("viewer");
    const app = await createApp(pool);
    const response = await request(app).get("/marketing/agent/analysis/summary").query({ tenantId });

    expect(response.status).toBe(200);
    expect(response.body.windowDays).toBe(30);
    expect(response.body.currencyMinorUnitExponent).toBe(0);
    expect(response.body.summary).toMatchObject({
      agent: "RINOVYX Smart Marketing Agent",
      capability: "analysis",
      mode: "local_rules_no_external_ai",
      metrics: {
        leads: "12",
        customers: "3",
        orders: "2",
        revenueMinorUnits: "4500000",
        currencyCode: "IRR",
        leadToCustomerBasisPoints: 2500,
        customerToOrderBasisPoints: 6666,
        averageOrderValueMinorUnits: "2250000"
      }
    });
    expect(response.body.limitations.join(" ")).toContain("اثبات پرداخت");
    expect(statements.some(sql => sql.includes("FROM customers") && sql.includes("converted_at"))).toBe(true);
    expect(statements.some(sql => sql.includes("FROM orders") && sql.includes("total_minor_units"))).toBe(true);
    const cohortOrdersQuery = statements.find(sql => sql.includes("FROM orders") && sql.includes("total_minor_units"));
    expect(cohortOrdersQuery).toContain("o.created_at >= c.converted_at");
    expect(statements.filter(sql => /^INSERT/i.test(sql.trim())).every(sql =>
      sql.includes("INSERT INTO security_audit_events")
    )).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("does not read another tenant's metrics when membership is absent", async () => {
    const foreignTenantId = "00000000-0000-4000-8000-000000000099";
    const { pool, statements } = createAnalyticsPool("manager", tenantId);
    const app = await createApp(pool);
    const response = await request(app).get("/marketing/agent/analysis/summary").query({ tenantId: foreignTenantId });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(statements.some(sql => sql.includes("FROM customers") && sql.includes("converted_at"))).toBe(false);
    expect(statements.some(sql => sql.includes("FROM orders") && sql.includes("total_minor_units"))).toBe(false);
    expect(statements.some(sql => sql === "ROLLBACK")).toBe(true);
  });
});
