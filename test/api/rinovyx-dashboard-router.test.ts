import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxDashboardRouter } from "../../src/api/rinovyx-dashboard-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function appWithPrincipal() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-dashboard-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(createRinovyxDashboardRouter(unusedPool as never));
  return app;
}

describe("RINOVYX Dashboard API boundary", () => {
  it("rejects unauthenticated dashboard reads", async () => {
    const app = express();
    app.use(createRinovyxDashboardRouter(unusedPool as never));
    const response = await request(app).get("/store/dashboard").query({ tenantId: "tenant-a" });
    expect(response.status).toBe(401);
  });

  it("fails closed when the dashboard Core capability is unavailable", async () => {
    const statements: string[] = [];
    const client = {
      query: async (sql: string) => {
        statements.push(sql);
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async (sql: string) => client.query(sql) };
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-dashboard-no-core", userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(createRinovyxDashboardRouter(pool as never));
    const response = await request(app).get("/store/dashboard")
      .query({ tenantId: "00000000-0000-4000-8000-000000000010" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "tenant_service_unavailable" });
    expect(statements.some(sql => /FROM customers|FROM products|FROM orders|customer_follow_ups/.test(sql))).toBe(false);
  });

  it("rejects malformed tenant selectors before database access", async () => {
    const app = await appWithPrincipal();
    const missing = await request(app).get("/store/dashboard");
    const blank = await request(app).get("/store/dashboard").query({ tenantId: " " });
    const control = await request(app).get("/store/dashboard").query({ tenantId: "tenant\u0000a" });
    expect(missing.status).toBe(400);
    expect(blank.status).toBe(400);
    expect(control.status).toBe(400);
    expect(missing.body).toEqual({ error: "invalid_tenant_selector" });
  });
});
