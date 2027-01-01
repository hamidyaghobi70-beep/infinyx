import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRinovyxCommissionRouter } from "../../src/api/rinovyx-commission-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unavailablePool = {
  connect: vi.fn(async () => { throw new Error("Database intentionally unavailable in boundary tests."); }),
  query: vi.fn(async () => { throw new Error("Database intentionally unavailable in boundary tests."); })
};

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-commission-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxCommissionRouter(unavailablePool as never));
  return app;
}

describe("RINOVYX commission API boundary", () => {
  beforeEach(() => vi.clearAllMocks());
  it("keeps the 7% policy endpoint behind authentication and tenant scope", async () => {
    const unauthenticated = express();
    unauthenticated.use(express.json());
    unauthenticated.use(createRinovyxCommissionRouter(unavailablePool as never));
    const denied = await request(unauthenticated).get("/commission/policy").query({ tenantId: "tenant-a" });
    expect(denied.status).toBe(401);

    const authenticated = await authenticatedApp();
    const unavailable = await request(authenticated).get("/commission/policy").query({ tenantId: "tenant-a" });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ error: "tenant_service_unavailable" });
    expect(unavailablePool.connect).toHaveBeenCalledOnce();
    expect(unavailablePool.query).not.toHaveBeenCalled();
  });

  it("keeps policy acceptance as a separate acknowledgement from the unpublished seller deposit contract", async () => {
    const unauthenticated = express();
    unauthenticated.use(express.json());
    unauthenticated.use(createRinovyxCommissionRouter(unavailablePool as never));
    const denied = await request(unauthenticated).post("/commission/policy/accept")
      .query({ tenantId: "tenant-a" }).send({ policyVersion: "rinovyx-platform-service-fee-7-percent-v1", termsDigest: "4d407a8d52c51daa1da2f46faef8f528c0b647d55931a3b67f4611b8aedee1c9" });
    expect(denied.status).toBe(401);
    const authenticated = await authenticatedApp();
    const retired = await request(authenticated).post("/commission/policy/accept")
      .query({ tenantId: "tenant-a" }).send({ policyVersion: "rinovyx-platform-service-fee-7-percent-v1", termsDigest: "4d407a8d52c51daa1da2f46faef8f528c0b647d55931a3b67f4611b8aedee1c9" });
    expect(retired.status).toBe(503);
    expect(retired.body).toEqual({ error: "tenant_service_unavailable" });
    expect(unavailablePool.connect).toHaveBeenCalledOnce();
    expect(unavailablePool.query).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated access to retired seller-remittance endpoints", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxCommissionRouter(unavailablePool as never));
    const response = await request(app).get("/commission/receivables").query({ tenantId: "tenant-a" });
    expect(response.status).toBe(401);
  });

  it("disables all legacy seller-paid commission and daily settlement routes in the buyer-paid deposit model", async () => {
    const app = await authenticatedApp();
    const requests = [
      request(app).get("/commission/statements").query({ tenantId: "tenant-a" }),
      request(app).get("/commission/receivables").query({ tenantId: "tenant-a" }),
      request(app).post("/commission/rates").query({ tenantId: "tenant-a" }).send({ rateBps: 700 }),
      request(app).post("/commission/orders/00000000-0000-4000-8000-000000000010/assess")
        .query({ tenantId: "tenant-a" }).send({}),
      request(app).post("/commission/settlements/close").query({ tenantId: "tenant-a" }).send({ settlementDate: "2026-12-19" }),
      request(app).post("/commission/statements/00000000-0000-4000-8000-000000000020/payment-submissions")
        .query({ tenantId: "tenant-a" }).send({ amountMinorUnits: "70000", currencyCode: "IRR", idempotencyKey: "legacy" }),
      request(app).post("/commission/payment-submissions/00000000-0000-4000-8000-000000000030/verify")
        .query({ tenantId: "tenant-a" }).send({}),
      request(app).post("/commission/payment-submissions/00000000-0000-4000-8000-000000000030/reject")
        .query({ tenantId: "tenant-a" }).send({})
    ];
    const responses = await Promise.all(requests);
    for (const response of responses) {
      expect(response.status).toBe(410);
      expect(response.body).toEqual({ error: "seller_commission_remittance_not_in_v1" });
    }
    expect(unavailablePool.connect).not.toHaveBeenCalled();
    expect(unavailablePool.query).not.toHaveBeenCalled();
  });
});
