import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxMarketingAgentRouter } from "../../src/api/rinovyx-marketing-agent-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

describe("RINOVYX marketing HTTP/Core boundary", () => {
  it("fails closed with 503 when the Core-owned capability was not injected", async () => {
    let databaseCalls = 0;
    const pool = {
      async connect() { databaseCalls += 1; throw new Error("Database access must not occur."); },
      async query() { databaseCalls += 1; throw new Error("Database access must not occur."); }
    };
    const principal = await createTestPrincipal({
      issuer: "https://issuer.rinovyx.test",
      audience: "rinovyx-api",
      subject: "marketing-core-gate-test",
      userId: "10000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxMarketingAgentRouter(pool as never));

    const response = await request(app)
      .post("/marketing/agent/draft")
      .query({ tenantId: "tenant-a" })
      .set("Idempotency-Key", "core-gate-test")
      .send({
        productId: "00000000-0000-4000-8000-000000000101",
        channel: "instagram"
      });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "marketing_agent_unavailable" });
    expect(databaseCalls).toBe(0);
  });
});
