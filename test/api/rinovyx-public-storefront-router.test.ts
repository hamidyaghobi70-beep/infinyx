import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createApiApp } from "../../src/api/app.js";

describe("RINOVYX public storefront host routing", () => {
  afterEach(() => {
    delete process.env.RINOVYX_BASE_DOMAIN;
    vi.restoreAllMocks();
  });

  it("renders a standalone storefront page on its assigned subdomain", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const storefront = {
      slug: "atelier",
      name: "Atelier",
      businessDescription: "Handmade products",
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      products: [{
        productId: "00000000-0000-4000-8000-000000000002",
        name: "Handmade item",
        description: "Local craft",
        priceMinorUnits: "1200000",
        currencyCode: "IRR",
        currencyMinorUnitExponent: 0
      }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ storefront }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app).get("/").set("Host", "atelier.rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.text).toContain("Atelier");
    expect(response.text).toContain("Handmade item");
    expect(response.text).toContain("ثبت درخواست سفارش");
    expect(response.text).toContain("می‌دانم این فقط درخواست سفارش است");
  });

  it("serves only published storefront data resolved from the direct Host header", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const storefront = {
      slug: "atelier",
      name: "Atelier",
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      products: [{ productId: "product-1", name: "Handmade item", priceMinorUnits: "1200000" }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ storefront }] });
    const router = createRinovyxPublicStorefrontRouter({ query } as unknown as Pool);
    const app = createApiApp({ publicRouter: router });

    const response = await request(app)
      .get("/api/public/storefront")
      .set("Host", "atelier.rinovyx.ir")
      .set("X-Forwarded-Host", "attacker.rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ storefront });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_public_storefront($1) AS storefront",
      ["atelier"]
    );
  });

  it("does not trust forwarded host values or resolve reserved platform labels", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const [forwarded, reserved] = await Promise.all([
      request(app).get("/api/public/storefront")
        .set("Host", "attacker.example")
        .set("X-Forwarded-Host", "atelier.rinovyx.ir"),
      request(app).get("/api/public/storefront").set("Host", "api.rinovyx.ir")
    ]);

    expect(forwarded.status).toBe(404);
    expect(reserved.status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });

  it("submits a public order request against the storefront host without trusting forwarded hosts", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockResolvedValue({ rows: [{ order_id: "00000000-0000-4000-8000-000000000001" }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .set("X-Forwarded-Host", "other.rinovyx.ir")
      .send({
        name: "Buyer",
        phone: "+44123456789",
        termsAccepted: true,
        termsVersion: "storefront-buyer-terms-v1",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 2 }]
      });

    expect(response.status).toBe(201);
    expect(response.body.status).toBe("submitted_for_seller_review");
    expect(query).toHaveBeenCalledTimes(1);
    expect(response.body.receiptConfirmationToken).toMatch(/^[a-f0-9]{64}$/u);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_submit_public_storefront_order");
    expect(query.mock.calls[0]?.[1]?.[0]).toBe("atelier");
    expect(query.mock.calls[0]?.[1]).toHaveLength(8);
    expect(query.mock.calls[0]?.[1]?.[6]).toMatch(/^[a-f0-9]{64}$/u);
    expect(query.mock.calls[0]?.[1]?.[6]).not.toBe(response.body.receiptConfirmationToken);
    expect(query.mock.calls[0]?.[1]?.[7]).toBe("storefront-buyer-terms-v1");
  });


  it("confirms buyer receipt using only a valid one-time bearer token", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockResolvedValue({ rows: [{ order_id: "00000000-0000-4000-8000-000000000001" }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const token = "a".repeat(64);
    const response = await request(app)
      .post("/api/public/storefront/orders/confirm-receipt")
      .set("Host", "atelier.rinovyx.ir")
      .send({ token });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("buyer_receipt_confirmed");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_confirm_public_order_receipt($1::bytea)::text AS order_id",
      [expect.any(Buffer)]
    );
    expect(query.mock.calls[0]?.[1]?.[0]).not.toEqual(Buffer.from(token, "utf8"));
  });

  it("rejects malformed or contactless order requests before database access", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        name: "Buyer",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }]
      });

    expect(response.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects an order when buyer terms are not accepted", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        name: "Buyer",
        phone: "+44123456789",
        termsAccepted: false,
        termsVersion: "storefront-buyer-terms-v1",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }]
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("invalid_order_request");
    expect(query).not.toHaveBeenCalled();
  });

  it("fails closed when the database function cannot be reached", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockRejectedValue(new Error("database unavailable"));
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app).get("/api/public/storefront").set("Host", "atelier.rinovyx.ir");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "storefront_unavailable" });
  });
});
