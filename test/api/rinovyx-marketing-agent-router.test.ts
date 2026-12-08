import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxMarketingAgentRouter } from "../../src/api/rinovyx-marketing-agent-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unavailablePool = {
  connect: async () => { throw new Error("Database is intentionally unavailable in this boundary test."); },
  query: async () => { throw new Error("Database is intentionally unavailable in this boundary test."); }
};
const productId = "00000000-0000-4000-8000-000000000001";

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-marketing-agent-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxMarketingAgentRouter(unavailablePool as never));
  return app;
}

describe("RINOVYX marketing agent API boundary", () => {
  it("rejects unauthenticated campaign performance requests", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxMarketingAgentRouter(unavailablePool as never));
    const response = await request(app).get("/marketing/agent/performance")
      .query({ tenantId: "tenant-a" });
    expect(response.status).toBe(401);
  });

  it("rejects unauthenticated plan requests", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxMarketingAgentRouter(unavailablePool as never));
    const response = await request(app).post("/marketing/agent/plan")
      .query({ tenantId: "tenant-a" })
      .send({ productId, channel: "instagram" });
    expect(response.status).toBe(401);
  });

  it("rejects unknown fields and unsupported channels before persistence", async () => {
    const app = await authenticatedApp();
    const unknown = await request(app).post("/marketing/agent/plan")
      .query({ tenantId: "tenant-a" })
      .send({ productId, channel: "instagram", publishNow: true });
    const unsupported = await request(app).post("/marketing/agent/plan")
      .query({ tenantId: "tenant-a" })
      .send({ productId, channel: "scrape-social" });
    expect(unknown.status).toBe(400);
    expect(unsupported.status).toBe(400);
  });

  it("validates a product identifier before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app).post("/marketing/agent/plan")
      .query({ tenantId: "tenant-a" })
      .send({ productId: "not-a-uuid", channel: "instagram" });
    expect(response.status).toBe(400);
  });
});
