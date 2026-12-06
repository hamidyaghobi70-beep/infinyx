import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxMarketingRouter } from "../../src/api/rinovyx-marketing-router.js";
import { evaluateTenantPermission } from "../../src/security/tenant-authorization.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unavailablePool = {
  connect: async () => { throw new Error("Database is intentionally unavailable in this boundary test."); },
  query: async () => { throw new Error("Database is intentionally unavailable in this boundary test."); }
};

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-marketing-api-test",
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

describe("RINOVYX marketing campaign API boundary", () => {
  it("rejects unauthenticated campaign access", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxMarketingRouter(unavailablePool as never));

    const response = await request(app).get("/marketing/campaigns").query({ tenantId: "tenant-a" });
    expect(response.status).toBe(401);
  });

  it("accepts ordinary tenant identifiers and reaches the protected persistence boundary", async () => {
    const app = await authenticatedApp();
    const response = await request(app).get("/marketing/campaigns").query({ tenantId: "tenant-a" });

    // The test pool deliberately fails on connect; 503 proves input validation
    // did not incorrectly reject ordinary letters or digits before authorization.
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "tenant_service_unavailable" });
  });

  it("rejects malformed campaign bodies before database access", async () => {
    const app = await authenticatedApp();
    const missingName = await request(app).post("/marketing/campaigns")
      .query({ tenantId: "tenant-a" })
      .send({ objective: "Increase qualified enquiries", channel: "instagram" });
    const unsupportedChannel = await request(app).post("/marketing/campaigns")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Spring", objective: "Increase qualified enquiries", channel: "scraped-social" });

    expect(missingName.status).toBe(400);
    expect(unsupportedChannel.status).toBe(400);
  });

  it("defines marketing permissions for operational roles and denies viewers", () => {
    expect(evaluateTenantPermission("owner", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("admin", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("manager", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("editor", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("viewer", "marketing.read")).toBe(true);
    expect(evaluateTenantPermission("viewer", "marketing.manage")).toBe(false);
  });
});
