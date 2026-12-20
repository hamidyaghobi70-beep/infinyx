import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createRinovyxMarketingRouter } from "../../src/api/rinovyx-marketing-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unavailablePool = {
  connect: vi.fn(async () => { throw new Error("Database is intentionally unavailable in this boundary test."); }),
  query: vi.fn(async () => { throw new Error("Database is intentionally unavailable in this boundary test."); })
};

const tenantId = "00000000-0000-4000-8000-000000000010";
const campaignId = "00000000-0000-4000-8000-000000000030";

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-campaign-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxMarketingRouter(unavailablePool as never));
  return app;
}

describe("RINOVYX V1 campaign management boundary", () => {
  it("requires authentication before disclosing the V1 feature boundary", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxMarketingRouter(unavailablePool as never));
    const response = await request(app).get("/marketing/campaigns").query({ tenantId });
    expect(response.status).toBe(401);
  });

  it("keeps the separate campaign-management suite disabled while Rina product-copy generation remains the V1 marketing surface", async () => {
    const app = await authenticatedApp();
    const responses = await Promise.all([
      request(app).get("/marketing/campaigns").query({ tenantId }),
      request(app).post("/marketing/campaigns").query({ tenantId }).send({ name: "test" }),
      request(app).patch("/marketing/campaigns/" + campaignId).query({ tenantId }).send({ status: "active" }),
      request(app).post("/marketing/campaigns/" + campaignId + "/generate-draft").query({ tenantId }).send({})
    ]);
    for (const response of responses) {
      expect(response.status).toBe(410);
      expect(response.body).toEqual({ error: "campaign_management_not_in_v1" });
    }
    expect(unavailablePool.connect).not.toHaveBeenCalled();
    expect(unavailablePool.query).not.toHaveBeenCalled();
  });
});
