import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createRinovyxCommissionRouter } from "../../src/api/rinovyx-commission-router.js";
import { createRinovyxOrderRouter } from "../../src/api/rinovyx-order-router.js";
import { createTestPrincipal } from "./test-principal.js";

const unavailablePool = {
  connect: vi.fn(async () => { throw new Error("No database access is expected for retired endpoints."); }),
  query: vi.fn(async () => { throw new Error("No database access is expected for retired endpoints."); })
};

async function appWithAuthenticatedOwner() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-deposit-model-boundary",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxOrderRouter(unavailablePool as never));
  app.use(createRinovyxCommissionRouter(unavailablePool as never));
  return app;
}

describe("RINOVYX V1 deposit model — retired direct-settlement boundaries", () => {
  it("does not accept a seller-reported payment receipt or a second seller-paid commission", async () => {
    const app = await appWithAuthenticatedOwner();
    const orderId = "00000000-0000-4000-8000-000000000010";
    const statementId = "00000000-0000-4000-8000-000000000020";
    const paymentSubmissionId = "00000000-0000-4000-8000-000000000030";
    const responses = await Promise.all([
      request(app).post(`/store/orders/${orderId}/payment-receipt`)
        .query({ tenantId: "tenant-a" }).send({ idempotencyKey: "legacy-receipt" }),
      request(app).get("/commission/statements").query({ tenantId: "tenant-a" }),
      request(app).get("/commission/receivables").query({ tenantId: "tenant-a" }),
      request(app).post("/commission/rates").query({ tenantId: "tenant-a" }).send({ rateBps: 700 }),
      request(app).post(`/commission/orders/${orderId}/assess`)
        .query({ tenantId: "tenant-a" }).send({}),
      request(app).post("/commission/settlements/close")
        .query({ tenantId: "tenant-a" }).send({ settlementDate: "2026-12-19" }),
      request(app).post(`/commission/statements/${statementId}/payment-submissions`)
        .query({ tenantId: "tenant-a" }).send({ amountMinorUnits: "700", currencyCode: "IRR", idempotencyKey: "legacy-payment" }),
      request(app).post(`/commission/payment-submissions/${paymentSubmissionId}/verify`)
        .query({ tenantId: "tenant-a" }).send({}),
      request(app).post(`/commission/payment-submissions/${paymentSubmissionId}/reject`)
        .query({ tenantId: "tenant-a" }).send({})
    ]);
    for (const response of responses) expect(response.status).toBe(410);
    expect(responses[0]?.body).toEqual({ error: "seller_payment_receipt_not_in_v1" });
    for (const response of responses.slice(1)) {
      expect(response.body).toEqual({ error: "seller_commission_remittance_not_in_v1" });
    }
    expect(unavailablePool.connect).not.toHaveBeenCalled();
    expect(unavailablePool.query).not.toHaveBeenCalled();
  }, 15_000);
});
