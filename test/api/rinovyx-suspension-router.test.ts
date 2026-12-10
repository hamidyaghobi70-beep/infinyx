import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxSuspensionRouter } from "../../src/api/rinovyx-suspension-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unavailablePool = {
  connect: async () => { throw new Error("Database intentionally unavailable in boundary tests."); },
  query: async () => { throw new Error("Database intentionally unavailable in boundary tests."); }
};

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-suspension-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxSuspensionRouter(unavailablePool as never));
  return app;
}

describe("RINOVYX suspension API boundary", () => {
  it("rejects unauthenticated suspension commands", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxSuspensionRouter(unavailablePool as never));
    const response = await request(app).post("/commission/suspensions/start")
      .query({ tenantId: "tenant-a" }).send({ settlementDate: "2026-12-06" });
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });

  it("rejects caller-controlled settlement dates before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app).post("/commission/suspensions/start")
      .query({ tenantId: "tenant-a" }).send({ settlementDate: "2020-01-01" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "empty_body_required" });
  });

  it("blocks tenant-initiated suspension until independent finance review", async () => {
    const app = await authenticatedApp();
    const response = await request(app).post("/commission/suspensions/start")
      .query({ tenantId: "tenant-a" }).send({});
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "independent_finance_review_required" });
  });

  it("rejects unexpected fields on suspension commands", async () => {
    const app = await authenticatedApp();
    const response = await request(app).post("/commission/suspensions/reactivate")
      .query({ tenantId: "tenant-a" }).send({ force: true });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "empty_body_required" });
  });

  it("blocks tenant reactivation pending independent finance review without database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app).post("/commission/suspensions/reactivate")
      .query({ tenantId: "tenant-a" }).send({});
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "independent_finance_review_required" });
  });
});
