import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxCommissionRouter } from "../../src/api/rinovyx-commission-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unavailablePool = {
  connect: async () => { throw new Error("Database intentionally unavailable in boundary tests."); },
  query: async () => { throw new Error("Database intentionally unavailable in boundary tests."); }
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
  it("rejects unauthenticated statement reads", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxCommissionRouter(unavailablePool as never));
    const response = await request(app).get("/commission/statements").query({ tenantId: "tenant-a" });
    expect(response.status).toBe(401);
  });

  it("rejects invalid commission rate rules before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app).post("/commission/rates")
      .query({ tenantId: "tenant-a" }).send({ rateBps: 10001, reason: "Invalid rate" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_commission_rate_rule" });
  });

  it("requires an audited reason when setting a commission rate", async () => {
    const app = await authenticatedApp();
    const response = await request(app).post("/commission/rates")
      .query({ tenantId: "tenant-a" }).send({ rateBps: 750 });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_commission_rate_rule" });
  });

  it("blocks flat tenant-wide rate changes until the V1 category policy is implemented", async () => {
    const app = await authenticatedApp();
    const response = await request(app).post("/commission/rates")
      .query({ tenantId: "tenant-a" })
      .send({ rateBps: 1000, reason: "Test-only proposed flat rate" });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "commission_policy_not_ready" });
  });

  it("validates seller payment confirmation before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/orders/00000000-0000-4000-8000-000000000010/assess")
      .query({ tenantId: "tenant-a" })
      .send({ salePaymentConfirmed: false });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "seller_payment_confirmation_required" });
  });

  it("rejects malformed order identifiers before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/orders/not-a-uuid/assess")
      .query({ tenantId: "tenant-a" })
      .send({ salePaymentConfirmed: true });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_order_id" });
  });

  it("blocks commission assessment until storefront attribution and category-rate snapshots are implemented", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/orders/00000000-0000-4000-8000-000000000010/assess")
      .query({ tenantId: "tenant-a" })
      .send({ salePaymentConfirmed: true });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "commission_policy_not_ready" });
  });

  it("rejects invalid close dates before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/settlements/close")
      .query({ tenantId: "tenant-a" })
      .send({ settlementDate: "2026-02-30" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_settlement_date" });
  });

  it("rejects today's settlement date because the Tehran day is not closed", async () => {
    const app = await authenticatedApp();
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date());
    const response = await request(app)
      .post("/commission/settlements/close")
      .query({ tenantId: "tenant-a" })
      .send({ settlementDate: today });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "settlement_day_not_closed" });
  });

  it("passes ordinary tenant selectors to the protected persistence boundary", async () => {
    const app = await authenticatedApp();
    const response = await request(app).get("/commission/statements").query({ tenantId: "tenant-a" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "tenant_service_unavailable" });
  });
  it("rejects payment submissions that do not provide a positive integer amount", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/statements/00000000-0000-4000-8000-000000000010/payment-submissions")
      .query({ tenantId: "tenant-a" })
      .send({ amountMinorUnits: "0", currencyCode: "IRR" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_payment_submission" });
  });

  it("requires a stable idempotency key for payment submissions", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/statements/00000000-0000-4000-8000-000000000010/payment-submissions")
      .query({ tenantId: "tenant-a" })
      .send({ amountMinorUnits: "100", currencyCode: "IRR" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_payment_submission" });
  });

  it("disables legacy tenant payment verification regardless of tenant role", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/payment-submissions/00000000-0000-4000-8000-000000000010/verify")
      .query({ tenantId: "tenant-a" })
      .send({});
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "payment_operation_not_available" });
  });

  it("disables legacy tenant payment rejection regardless of tenant role", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/commission/payment-submissions/00000000-0000-4000-8000-000000000010/reject")
      .query({ tenantId: "tenant-a" })
      .send({ reason: "Bank receipt not found" });
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "payment_operation_not_available" });
  });

});
