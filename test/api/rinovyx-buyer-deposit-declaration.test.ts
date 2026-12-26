import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createApiApp } from "../../src/api/app.js";

describe("RINOVYX buyer card-to-card deposit declaration", () => {
  afterEach(() => {
    delete process.env.RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF;
    delete process.env.RINOVYX_REAL_MONEY_ENABLED;
  });

  it("uses the order-bound buyer credential and server-derived destination and amount", async () => {
    process.env.RINOVYX_REAL_MONEY_ENABLED = "true";
    process.env.RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF = "rinovyx-main-deposit";
    const token = "a".repeat(64);
    const declarationId = "00000000-0000-4000-8000-000000000128";
    const query = vi.fn().mockResolvedValue({
      rows: [{ result: { status: "submitted", declarationId, amountMinorUnits: 70000 } }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/deposit-payment-declaration")
      .send({
        token,
        idempotencyKey: "buyer-transfer-key-000128",
        transferReference: "987654321012"
      });

    expect(response.status).toBe(202);
    expect(response.body).toEqual({
      status: "submitted",
      declarationId,
      amountMinorUnits: 70000,
      bankVerificationStatus: "pending"
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_submit_buyer_deposit_payment_declaration");
    expect(query.mock.calls[0]?.[1]).toEqual([
      createHash("sha256").update(token, "utf8").digest(),
      "buyer-transfer-key-000128",
      "rinovyx-main-deposit",
      "987654321012"
    ]);
    expect(query.mock.calls[0]?.[1]).not.toContain(token);
  });

  it("rejects malformed or extra buyer-supplied fields before database access", async () => {
    process.env.RINOVYX_REAL_MONEY_ENABLED = "true";
    process.env.RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF = "rinovyx-main-deposit";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/deposit-payment-declaration")
      .send({
        token: "not-a-token",
        orderId: "00000000-0000-4000-8000-000000000001",
        amountMinorUnits: 1,
        idempotencyKey: "buyer-transfer-key-000128",
        transferReference: "987654321012"
      });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_deposit_payment_declaration" });
    expect(query).not.toHaveBeenCalled();
  });

  it("does not accept buyer payment declarations while real-money collection is disabled", async () => {
    process.env.RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF = "rinovyx-main-deposit";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/deposit-payment-declaration")
      .send({
        token: "a".repeat(64),
        idempotencyKey: "buyer-transfer-key-000128",
        transferReference: "987654321012"
      });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "platform_deposit_collection_disabled" });
    expect(query).not.toHaveBeenCalled();
  });

  it("fails closed when the platform destination reference is not configured", async () => {
    process.env.RINOVYX_REAL_MONEY_ENABLED = "true";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/deposit-payment-declaration")
      .send({
        token: "a".repeat(64),
        idempotencyKey: "buyer-transfer-key-000128",
        transferReference: "987654321012"
      });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "deposit_destination_not_configured" });
    expect(query).not.toHaveBeenCalled();
  });
});
