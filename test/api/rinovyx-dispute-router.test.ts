import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxDisputeRouter } from "../../src/api/rinovyx-dispute-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unavailablePool = {
  connect: async () => { throw new Error("Database intentionally unavailable in boundary tests."); },
  query: async () => { throw new Error("Database intentionally unavailable in boundary tests."); }
};

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-dispute-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxDisputeRouter(unavailablePool as never));
  return app;
}

describe("RINOVYX commission dispute API boundary", () => {
  it("rejects unauthenticated dispute reads", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxDisputeRouter(unavailablePool as never));
    const response = await request(app).get("/commission/disputes").query({ tenantId: "tenant-a" });
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });

  it("rejects malformed assessment identifiers before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app).post("/commission/assessments/not-a-uuid/disputes")
      .query({ tenantId: "tenant-a" })
      .send({ reasonCode: "order_refunded", description: "The order was returned and refunded." });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_assessment_id" });
  });

  it("requires a recognized dispute reason and substantive description", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/assessments/00000000-0000-4000-8000-000000000010/disputes")
      .query({ tenantId: "tenant-a" })
      .send({ reasonCode: "unknown", description: "not enough" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_dispute_submission" });
  });

  it("rejects unexpected fields in dispute submissions", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/assessments/00000000-0000-4000-8000-000000000010/disputes")
      .query({ tenantId: "tenant-a" })
      .send({ reasonCode: "order_refunded", description: "The order was returned and refunded.", approved: true });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_dispute_submission" });
  });

  it("rejects malformed dispute identifiers before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app).post("/commission/disputes/not-a-uuid/review")
      .query({ tenantId: "tenant-a" }).send({ decision: "approve", reason: "Reviewed evidence." });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_dispute_id" });
  });

  it("requires a review decision and reason", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/disputes/00000000-0000-4000-8000-000000000010/review")
      .query({ tenantId: "tenant-a" }).send({ decision: "approve", reason: " " });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_dispute_review" });
  });

  it("does not allow callers to submit a review outcome as an arbitrary state", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/disputes/00000000-0000-4000-8000-000000000010/review")
      .query({ tenantId: "tenant-a" }).send({ state: "posted", decision: "approve", reason: "Reviewed evidence." });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_dispute_review" });
  });
});
