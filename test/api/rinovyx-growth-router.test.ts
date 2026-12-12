import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxGrowthRouter } from "../../src/api/rinovyx-growth-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
    subject: "rinovyx-growth-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxGrowthRouter(unusedPool as never));
  return app;
}

describe("RINOVYX Growth API boundary", () => {


  it("requires authentication and a valid tenant selector for channel attribution reports", async () => {
    const unauthenticated = express();
    unauthenticated.use(express.json());
    unauthenticated.use(createRinovyxGrowthRouter(unusedPool as never));
    const denied = await request(unauthenticated).get("/growth/attribution").query({ tenantId: "tenant-a" });
    const deniedReferrals = await request(unauthenticated).get("/growth/referrals").query({ tenantId: "tenant-a" });
    const authenticated = await authenticatedApp();
    const malformedTenant = await request(authenticated).get("/growth/attribution").query({ tenantId: " " });
    const malformedReferralTenant = await request(authenticated).get("/growth/referrals").query({ tenantId: " " });
    expect(denied.status).toBe(401);
    expect(deniedReferrals.status).toBe(401);
    expect(malformedTenant.status).toBe(400);
    expect(malformedReferralTenant.status).toBe(400);
  });

  it("requires authentication and a valid tenant selector for QR retrieval", async () => {
    const unauthenticated = express();
    unauthenticated.use(express.json());
    unauthenticated.use(createRinovyxGrowthRouter(unusedPool as never));
    const denied = await request(unauthenticated)
      .get("/growth/links/00000000-0000-4000-8000-000000000001/qr")
      .query({ tenantId: "tenant-a" });

    const authenticated = await authenticatedApp();
    const malformedTenant = await request(authenticated)
      .get("/growth/links/00000000-0000-4000-8000-000000000001/qr")
      .query({ tenantId: " " });
    expect(denied.status).toBe(401);
    expect(malformedTenant.status).toBe(400);
  });

  it("rejects unauthenticated link listing and creation", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxGrowthRouter(unusedPool as never));
    const list = await request(app).get("/growth/links").query({ tenantId: "tenant-a" });
    const create = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "store", channel: "seller_social" });
    expect(list.status).toBe(401);
    expect(create.status).toBe(401);
  });

  it("rejects malformed tenant selectors before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app).get("/growth/links").query({ tenantId: " " });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_tenant_selector" });
  });

  it("rejects unknown fields, direct attribution and malformed targets", async () => {
    const app = await authenticatedApp();
    const unknown = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "store", channel: "seller_social", arbitrary: true });
    const direct = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "store", channel: "direct" });
    const product = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "product", channel: "seller_social", productId: "not-a-uuid" });
    const wrongCustomerChannel = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "customer_invite", channel: "seller_referral" });
    const wrongSellerChannel = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "seller_invite", channel: "customer_referral" });
    expect(unknown.status).toBe(400);
    expect(direct.status).toBe(400);
    expect(product.status).toBe(400);
    expect(wrongCustomerChannel.status).toBe(400);
    expect(wrongSellerChannel.status).toBe(400);
  });

  it("fails closed when the public storefront domain is not configured", async () => {
    const app = await authenticatedApp();
    const previous = process.env.RINOVYX_BASE_DOMAIN;
    delete process.env.RINOVYX_BASE_DOMAIN;
    try {
      const response = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
        .send({ kind: "store", channel: "seller_social" });
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "growth_links_not_configured" });
    } finally {
      if (previous === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
      else process.env.RINOVYX_BASE_DOMAIN = previous;
    }
  });
});
