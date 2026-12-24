import express from "express";
import type { Router } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createPlatformFinanceRouter } from "../../src/api/platform-finance-router.js";
import { createRinovyxBuyerWalletRouter } from "../../src/api/rinovyx-buyer-wallet-router.js";
import { createWebSessionAuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";
import { markVerifiedWebSession } from "../../src/core/verified-web-session.js";

const NOW = new Date("2026-12-25T10:00:00.000Z");

async function authenticatedApp(router: Router) {
  const principal = await createWebSessionAuthenticatedPrincipal(markVerifiedWebSession({
    userId: "10000000-0000-4000-8000-000000000001",
    issuer: "https://identity.infinyx.test",
    subject: "rinovyx-test-principal",
    idleExpiresAt: new Date(NOW.getTime() + 60_000),
    absoluteExpiresAt: new Date(NOW.getTime() + 300_000),
    mfaAssurance: {
      authTime: Math.floor(NOW.getTime() / 1000),
      acr: "urn:rinovyx:loa:2",
      amr: ["pwd", "otp"]
    }
  }), "infinyx-api", NOW);
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(router);
  return app;
}

describe("RINOVYX buyer fee cash remainder API boundary", () => {
  it("rejects unauthenticated buyer declarations before database access", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createRinovyxBuyerWalletRouter(pool as never));
    const response = await request(app)
      .post("/buyer/fee-checkouts/10000000-0000-4000-8000-000000000099/cash-declarations")
      .set("Idempotency-Key", "fee-cash-declaration-test-00000001")
      .send({ transferReference: "buyer-reference-001" });
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed buyer declaration input before database access", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = await authenticatedApp(createRinovyxBuyerWalletRouter(pool as never));
    const response = await request(app)
      .post("/buyer/fee-checkouts/not-a-uuid/cash-declarations")
      .set("Idempotency-Key", "fee-cash-declaration-test-00000001")
      .send({ amountMinorUnits: "4500", transferReference: "buyer-reference-001" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_fee_cash_declaration" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("keeps a valid buyer cash declaration fail-closed until capture and split accounting are complete", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = await authenticatedApp(createRinovyxBuyerWalletRouter(pool as never));
    const response = await request(app)
      .post("/buyer/fee-checkouts/10000000-0000-4000-8000-000000000099/cash-declarations")
      .set("Idempotency-Key", "fee-cash-declaration-test-00000001")
      .send({ transferReference: "buyer-reference-001" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "buyer_fee_cash_declaration_not_enabled" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated buyer fee checkout capture before database access", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createRinovyxBuyerWalletRouter(pool as never));
    const response = await request(app)
      .post("/buyer/fee-checkouts/10000000-0000-4000-8000-000000000099/capture")
      .send({});
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("keeps authenticated fee checkout capture disabled until refunds and seller confirmation are integrated", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = await authenticatedApp(createRinovyxBuyerWalletRouter(pool as never));
    const response = await request(app)
      .post("/buyer/fee-checkouts/10000000-0000-4000-8000-000000000099/capture")
      .send({});
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "buyer_fee_checkout_capture_not_enabled" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated finance review before database access", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app)
      .post("/finance/buyer-fee-cash-declarations/10000000-0000-4000-8000-000000000099/verify")
      .send({ reason: "Manual evidence checked against receiving account" });
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("validates the finance review reason before database access", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = await authenticatedApp(createPlatformFinanceRouter(pool as never));
    const response = await request(app)
      .post("/finance/buyer-fee-cash-declarations/10000000-0000-4000-8000-000000000099/verify")
      .send({ reason: "   " });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_fee_cash_declaration_review" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("keeps authenticated finance review disabled until the complete financial lifecycle is accepted", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = await authenticatedApp(createPlatformFinanceRouter(pool as never));
    const response = await request(app)
      .post("/finance/buyer-fee-cash-declarations/10000000-0000-4000-8000-000000000099/verify")
      .send({ reason: "Manual evidence checked against receiving account" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "buyer_fee_cash_review_not_enabled" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("keeps the finance queue private and disabled for authenticated users", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = await authenticatedApp(createPlatformFinanceRouter(pool as never));
    const response = await request(app).get("/finance/buyer-fee-cash-declarations");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "buyer_fee_cash_review_not_enabled" });
    expect(pool.connect).not.toHaveBeenCalled();
  });
});
