import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxFollowUpRouter } from "../../src/api/rinovyx-follow-up-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function authenticatedApp(pool: unknown = unusedPool) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-follow-up-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxFollowUpRouter(pool as never));
  return app;
}

describe("RINOVYX internal Follow-up API boundary", () => {
  it("rejects unauthenticated reads and writes", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxFollowUpRouter(unusedPool as never));
    const listed = await request(app).get("/store/follow-ups").query({ tenantId: "tenant-a" });
    const created = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", title: "Call back", dueAt: "2026-12-06T10:00:00Z" });
    expect(listed.status).toBe(401);
    expect(created.status).toBe(401);
  });

  it("blocks new follow-up creation during merchant suspension", async () => {
    const statements: string[] = [];
    const client = { query: async (sql: string) => {
      statements.push(sql);
      if (sql.includes("FROM tenant_memberships")) return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      if (sql.includes("FROM rinovyx_merchant_service_suspensions")) return { rows: [{ suspension_id: "00000000-0000-4000-8000-000000000050" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }, release: () => undefined };
    const app = await authenticatedApp({ connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) });
    const response = await request(app).post("/store/follow-ups").query({ tenantId: "00000000-0000-4000-8000-000000000010" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", title: "تماس", dueAt: "2026-12-09T10:00:00Z" });
    expect(response.status).toBe(423);
    expect(response.body).toEqual({ error: "merchant_services_suspended" });
    expect(statements.some(sql => sql.includes("INSERT INTO customer_follow_ups"))).toBe(false);
    expect(statements.some(sql => sql === "ROLLBACK")).toBe(true);
  });

  it("validates tenant, filters, identifiers, dates, status and unexpected fields before DB access", async () => {
    const app = await authenticatedApp();
    const tenant = await request(app).get("/store/follow-ups").query({ tenantId: " " });
    const filter = await request(app).get("/store/follow-ups").query({ tenantId: "tenant-a", status: "pending" });
    const customer = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "bad-id", title: "Call back", dueAt: "2026-12-06T10:00:00Z" });
    const date = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", title: "Call back", dueAt: "tomorrow" });
    const extra = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", title: "Call back", dueAt: "2026-12-06T10:00:00Z", sendEmail: true });
    const patch = await request(app).patch("/store/follow-ups/bad-id").query({ tenantId: "tenant-a" }).send({ status: "sent" });
    expect(tenant.status).toBe(400);
    expect(filter.status).toBe(400);
    expect(customer.status).toBe(400);
    expect(date.status).toBe(400);
    expect(extra.status).toBe(400);
    expect(patch.status).toBe(400);
  });
});
