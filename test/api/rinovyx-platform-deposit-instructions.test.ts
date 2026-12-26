import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createApiApp } from "../../src/api/app.js";

const ENV_KEYS = [
  "RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF",
  "RINOVYX_DEPOSIT_ACCOUNT_HOLDER_NAME",
  "RINOVYX_DEPOSIT_CARD_NUMBER",
  "RINOVYX_DEPOSIT_IBAN",
  "RINOVYX_REAL_MONEY_ENABLED"
] as const;

describe("RINOVYX buyer platform-deposit instructions", () => {
  afterEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
  });

  function configureDestination(): void {
    process.env.RINOVYX_REAL_MONEY_ENABLED = "true";
    process.env.RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF = "rinovyx-main-deposit";
    process.env.RINOVYX_DEPOSIT_ACCOUNT_HOLDER_NAME = "RINOVYX";
    process.env.RINOVYX_DEPOSIT_CARD_NUMBER = "6037997512345670";
  }

  it("returns only runtime-configured platform destination details after order-token authorization", async () => {
    configureDestination();
    const token = "b".repeat(64);
    const query = vi.fn().mockResolvedValue({
      rows: [{ instructions: { status: "available", amountMinorUnits: "70000", currencyCode: "IRR" } }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/platform-deposit-instructions")
      .send({ token });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.body).toEqual({
      instructions: {
        accountHolderName: "RINOVYX",
        cardNumber: "6037997512345670",
        amountMinorUnits: "70000",
        currencyCode: "IRR",
        verificationMode: "manual_admin_review"
      }
    });
    expect(JSON.stringify(response.body)).not.toContain("rinovyx-main-deposit");
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_get_buyer_platform_deposit_instructions");
    expect(query.mock.calls[0]?.[1]).toEqual([createHash("sha256").update(token, "utf8").digest()]);
    expect(query.mock.calls[0]?.[1]).not.toContain(token);
  });

  it("does not disclose runtime destination configuration to an invalid order credential", async () => {
    configureDestination();
    const query = vi.fn().mockResolvedValue({
      rows: [{ instructions: { status: "credential_unavailable" } }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/platform-deposit-instructions")
      .send({ token: "c".repeat(64) });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "buyer_order_credential_unavailable" });
    expect(JSON.stringify(response.body)).not.toContain("not_configured");
  });

  it("keeps real-money collection disabled unless the explicit runtime flag is true", async () => {
    process.env.RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF = "rinovyx-main-deposit";
    process.env.RINOVYX_DEPOSIT_ACCOUNT_HOLDER_NAME = "RINOVYX";
    process.env.RINOVYX_DEPOSIT_CARD_NUMBER = "6037997512345670";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/platform-deposit-instructions")
      .send({ token: "g".repeat(64) });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "platform_deposit_collection_disabled" });
    expect(query).not.toHaveBeenCalled();
  });

  it("fails closed when the authorized platform destination is not configured", async () => {
    process.env.RINOVYX_REAL_MONEY_ENABLED = "true";
    const query = vi.fn().mockResolvedValue({
      rows: [{ instructions: { status: "available", amountMinorUnits: "70000", currencyCode: "IRR" } }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/platform-deposit-instructions")
      .send({ token: "d".repeat(64) });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "platform_deposit_destination_not_configured" });
  });

  it("rejects malformed or extra fields before database access", async () => {
    configureDestination();
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/platform-deposit-instructions")
      .send({ token: "not-a-token", orderId: "00000000-0000-4000-8000-000000000001" });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_platform_deposit_instructions_token" });
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects an invalid configured card number without exposing it", async () => {
    process.env.RINOVYX_REAL_MONEY_ENABLED = "true";
    process.env.RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF = "rinovyx-main-deposit";
    process.env.RINOVYX_DEPOSIT_ACCOUNT_HOLDER_NAME = "RINOVYX";
    process.env.RINOVYX_DEPOSIT_CARD_NUMBER = "1111111111111111";
    const query = vi.fn().mockResolvedValue({
      rows: [{ instructions: { status: "available", amountMinorUnits: "70000", currencyCode: "IRR" } }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/platform-deposit-instructions")
      .send({ token: "e".repeat(64) });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "platform_deposit_destination_not_configured" });
    expect(JSON.stringify(response.body)).not.toContain("1111111111111111");
  });

  it("returns a distinct conflict when the buyer already declared the deposit", async () => {
    configureDestination();
    const query = vi.fn().mockResolvedValue({
      rows: [{ instructions: { status: "deposit_declaration_already_submitted" } }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/platform-deposit-instructions")
      .send({ token: "f".repeat(64) });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "deposit_declaration_already_submitted" });
  });
});
