import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxFollowUpRouter } from "../../src/api/rinovyx-follow-up-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function authenticatedApp() {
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
  app.use(createRinovyxFollowUpRouter(unusedPool as never));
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

  it("rejects unauthenticated acquisition-agent suggestions", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxFollowUpRouter(unusedPool as never));
    const response = await request(app).post("/store/follow-ups/agent/suggest")
      .query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002" });
    expect(response.status).toBe(401);
  });

  it("validates acquisition-agent input before database access", async () => {
    const app = await authenticatedApp();
    const invalidId = await request(app).post("/store/follow-ups/agent/suggest")
      .query({ tenantId: "tenant-a" }).send({ customerId: "bad-id" });
    const unexpected = await request(app).post("/store/follow-ups/agent/suggest")
      .query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", sendMessage: true });
    expect(invalidId.status).toBe(400);
    expect(invalidId.body).toEqual({ error: "invalid_acquisition_agent_request" });
    expect(unexpected.status).toBe(400);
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
