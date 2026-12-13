import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createApiApp } from "../../src/api/app.js";

describe("RINOVYX public storefront host routing", () => {
  beforeEach(() => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a).toString("base64");
    process.env.RINOVYX_BUYER_RECEIPT_TOKEN_HMAC_KEY = Buffer.alloc(32, 0x6b).toString("base64");
  });

  afterEach(() => {
    delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
    delete process.env.RINOVYX_BUYER_RECEIPT_TOKEN_HMAC_KEY;
    delete process.env.RINOVYX_BASE_DOMAIN;
    delete process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
    vi.restoreAllMocks();
  });

  it("renders products with explicit direct buyer-to-seller payment disclosure", async () => {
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
    expect(response.text).toContain("Atelier");
    expect(response.text).toContain("Handmade item");
    expect(response.text).toContain("خرید مستقیم از فروشنده");
    expect(response.text).toContain("RINOVYX هیچ وجهی دریافت یا پردازش نمی‌کند");
    expect(response.text).toContain("تنظیمات حریم خصوصی");
    expect(response.text).toContain("موافقت با تحلیل بازدید");
    expect(response.text).toContain("عدم موافقت");
    expect(response.text).toContain("تنظیمات حریم خصوصی");
    expect(response.text).toContain("removeItem(visitorKeyName)");
    expect(response.text).not.toContain("order-form");
    expect(response.text).toContain('name="phone"');
    expect(response.text).toContain("ثبت درخواست خرید");
    expect(response.text).toContain("shareContactWithSeller");
    expect(response.text).toContain("storefront-direct-settlement-v2");
    expect(response.text).toContain("هیچ وجهی دریافت یا پردازش نمی‌کند");
    expect(response.text).toContain("مبلغ کالا را مستقیماً به فروشنده می‌پردازید");
    expect(response.text).toContain("ارسال رسید پرداخت");
    expect(response.text).toContain("بدون ثبت رسید، فروش برای محاسبه کمیسیون ثبت نمی‌شود");
    expect(response.text).toContain("storefront-direct-settlement-v2");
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

  it("records a consented direct-settlement order intent without processing buyer payment", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const orderId = "00000000-0000-4000-8000-000000000099";
    const query = vi.fn().mockResolvedValue({
      rows: [{ result: { orderId, replayed: false, buyerReceiptTokenIssued: true } }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        name: "Buyer",
        phone: "+44123456789",
        email: "buyer@example.com",
        notes: "Please contact me",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "00000000-0000-4000-8000-000000000001",
        termsVersion: "storefront-direct-settlement-v2",
        termsAccepted: true,
        shareContactWithSeller: true
      });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      orderId,
      status: "submitted_to_seller",
      paymentRequiredThroughRinovyx: false,
      buyerPaysSellerDirectly: true,
      buyerReceiptToken: expect.stringMatching(/^[a-f0-9]{64}$/u),
      buyerReceiptUploadPath: "/api/public/storefront/orders/receipt-evidence",
      buyerReceiptUrl: expect.stringMatching(/^\\/buyer\\/receipt#token=[a-f0-9]{64}$/u),
      replayed: false
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_submit_encrypted_direct_settlement_order_intent_with_buyer_token_v2");
    expect(query.mock.calls[0]?.[1]?.[0]).toBe("atelier");
    expect(query.mock.calls[0]?.[1]?.[1]).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$/u);
    expect(query.mock.calls[0]?.[1]?.[1]).not.toBe("Buyer");
    expect(query.mock.calls[0]?.[1]?.[2]).toMatch(/^v1\./u);
    expect(query.mock.calls[0]?.[1]?.[3]).toMatch(/^v1\./u);
    expect(query.mock.calls[0]?.[1]?.[4]).toMatch(/^v1\./u);
    expect(query.mock.calls[0]?.[1]?.[8]).toBe("storefront-direct-settlement-v2");
    expect(query.mock.calls[0]?.[1]?.[9]).toBe(true);
    expect(query.mock.calls[0]?.[1]?.[10]).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("serves a no-store buyer receipt upload page without putting bearer tokens in the server request", async () => {
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app).get("/buyer/receipt");
    expect(response.status).toBe(200);
    expect(response.text).toContain("ارسال رسید پرداخت");
    expect(response.text).toContain("/api/public/storefront/orders/receipt-evidence");
    expect(response.text).toContain("history.replaceState");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(query).not.toHaveBeenCalled();
  });

  it("fails closed when buyer receipt token HMAC key is not configured", async () => {
    delete process.env.RINOVYX_BUYER_RECEIPT_TOKEN_HMAC_KEY;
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
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "00000000-0000-4000-8000-000000000005",
        termsVersion: "storefront-direct-settlement-v2",
        termsAccepted: true,
        shareContactWithSeller: true
      });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "buyer_receipt_token_unavailable" });
    expect(query).not.toHaveBeenCalled();
  });

  it("fails closed when buyer contact encryption is not configured", async () => {
    delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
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
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "00000000-0000-4000-8000-000000000004",
        termsVersion: "storefront-direct-settlement-v2",
        termsAccepted: true,
        shareContactWithSeller: true
      });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "buyer_contact_encryption_unavailable" });
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects an empty order intent before database access", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_order_intent_or_required_consent_missing" });
    expect(query).not.toHaveBeenCalled();
  });

  it("returns the original order id for an idempotent replay", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const orderId = "00000000-0000-4000-8000-000000000099";
    const query = vi.fn().mockResolvedValue({
      rows: [{ result: { orderId, replayed: true, buyerReceiptTokenIssued: true } }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        name: "Buyer",
        phone: "+44123456789",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "00000000-0000-4000-8000-000000000003",
        termsVersion: "storefront-direct-settlement-v2",
        termsAccepted: true,
        shareContactWithSeller: true
      });
    expect(response.status).toBe(200);
    expect(response.body.replayed).toBe(true);
    expect(response.body.orderId).toBe(orderId);
  });

  it("requires explicit direct-settlement and seller contact-sharing consent", async () => {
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
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }],
        idempotencyKey: "00000000-0000-4000-8000-000000000002",
        termsVersion: "storefront-direct-settlement-v2",
        termsAccepted: true,
        shareContactWithSeller: false
      });
    expect(response.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects storefront order submission on an unassigned host", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "attacker.example")
      .send({ name: "Buyer" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "storefront_not_found" });
    expect(query).not.toHaveBeenCalled();
  });


  it("records a consented, pseudonymous landing event and never stores the raw visitor key", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY = "ab".repeat(32);
    const query = vi.fn().mockResolvedValue({ rows: [{ recorded: true }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const visitorKey = "A".repeat(43);
    const response = await request(app)
      .post("/api/public/growth/landing?rvx_ref=ABCDEF0123456789")
      .set("Host", "atelier.rinovyx.ir")
      .send({
        eventId: "00000000-0000-4000-8000-000000000009",
        visitorKey,
        analyticsConsent: true,
        landingPath: "/products/item"
      });

    expect(response.status).toBe(202);
    expect(response.body).toEqual({ accepted: true });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_record_public_growth_touch($1, $2, $3::uuid, $4, $5) AS recorded",
      [
        "atelier", "ABCDEF0123456789", "00000000-0000-4000-8000-000000000009",
        expect.stringMatching(/^[a-f0-9]{64}$/u), "/products/item"
      ]
    );
    expect(query.mock.calls[0]?.[1]).not.toContain(visitorKey);
    delete process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
  });


  it("serves seller invitation landing only on the platform base domain", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const [valid, spoofed] = await Promise.all([
      request(app).get("/seller/invite?rvx_store=atelier&rvx_ref=ABCDEF0123456789").set("Host", "rinovyx.ir"),
      request(app).get("/seller/invite?rvx_store=atelier&rvx_ref=ABCDEF0123456789").set("Host", "attacker.example")
    ]);
    expect(valid.status).toBe(200);
    expect(valid.headers["cache-control"]).toBe("no-store");
    expect(valid.headers["referrer-policy"]).toBe("no-referrer");
    expect(valid.headers["x-content-type-options"]).toBe("nosniff");
    expect(valid.text).toContain("دعوت فروشنده به RINOVYX");
    expect(valid.text).toContain('href="/auth/login"');
    expect(valid.text).toContain("removeItem(visitorKeyName)");
    expect(spoofed.status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });

  it("records a seller-invitation landing on the base host only with a valid store slug", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY = "ab".repeat(32);
    const query = vi.fn().mockResolvedValue({ rows: [{ recorded: true }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/growth/landing?rvx_ref=ABCDEF0123456789&rvx_store=atelier")
      .set("Host", "rinovyx.ir")
      .send({
        eventId: "00000000-0000-4000-8000-000000000010",
        visitorKey: "B".repeat(43),
        analyticsConsent: true,
        landingPath: "/seller/invite"
      });
    expect(response.status).toBe(202);
    expect(query.mock.calls[0]?.[1]?.[0]).toBe("atelier");
    expect(query.mock.calls[0]?.[1]?.[1]).toBe("ABCDEF0123456789");
  });

  it("rejects tracking without explicit analytics consent or with unknown fields", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY = "ab".repeat(32);
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const common = {
      eventId: "00000000-0000-4000-8000-000000000009",
      visitorKey: "A".repeat(43),
      landingPath: "/"
    };
    const [noConsent, extraField] = await Promise.all([
      request(app).post("/api/public/growth/landing").set("Host", "atelier.rinovyx.ir")
        .send({ ...common, analyticsConsent: false }),
      request(app).post("/api/public/growth/landing").set("Host", "atelier.rinovyx.ir")
        .send({ ...common, analyticsConsent: true, ipAddress: "192.0.2.1" })
    ]);
    expect(noConsent.status).toBe(400);
    expect(extraField.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
    delete process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
  });

  it("rejects malformed referral codes and fails closed when tracking secret is absent", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY = "ab".repeat(32);
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const body = {
      eventId: "00000000-0000-4000-8000-000000000009",
      visitorKey: "A".repeat(43),
      analyticsConsent: true,
      landingPath: "/"
    };
    const badCode = await request(app).post("/api/public/growth/landing?rvx_ref=../../admin")
      .set("Host", "atelier.rinovyx.ir").send(body);
    delete process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
    const missingSecret = await request(app).post("/api/public/growth/landing")
      .set("Host", "atelier.rinovyx.ir").send(body);
    expect(badCode.status).toBe(400);
    expect(missingSecret.status).toBe(503);
    expect(query).not.toHaveBeenCalled();
  });

  it("returns only privacy-minimized buyer order status for a valid bearer token", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ order_status: { orderId: "00000000-0000-4000-8000-000000000099", status: "confirmed", totalMinorUnits: "1000" } }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/status")
      .send({ token: "b".repeat(64) });

    expect(response.status).toBe(200);
    expect(response.body.order).toEqual({
      orderId: "00000000-0000-4000-8000-000000000099",
      status: "confirmed",
      totalMinorUnits: "1000"
    });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_get_public_order_status");
  });

  it("rejects malformed buyer order status tokens without querying the database", async () => {
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/status")
      .send({ token: "not-a-token", unexpected: true });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_order_status_token" });
    expect(query).not.toHaveBeenCalled();
  });

  it("confirms buyer delivery and fails closed when private receipt storage is not configured", async () => {
    const orderId = "00000000-0000-4000-8000-000000000099";
    const query = vi.fn().mockResolvedValue({ rows: [{ order_id: orderId }] });
    const fetcher = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool,
        { receiptStorage: null, fetcher: fetcher as unknown as typeof fetch }
      )
    });
    const token = "a".repeat(64);
    const [confirm, upload] = await Promise.all([
      request(app).post("/api/public/storefront/orders/confirm-receipt").send({ token }),
      request(app).post("/api/public/storefront/orders/receipt-evidence")
        .set("Authorization", "Bearer " + token).set("Content-Type", "application/pdf").send(Buffer.from("%PDF-1.4"))
    ]);
    expect(confirm.status).toBe(200);
    expect(confirm.body).toEqual({ orderId, status: "buyer_receipt_confirmed" });
    expect(upload.status).toBe(503);
    expect(upload.body).toEqual({ error: "private_receipt_storage_not_configured" });
    expect(query).toHaveBeenCalledTimes(1);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rate-limits buyer status token enumeration and never exposes private contact fields", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ order_status: null }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const attempts = [];
    for (let index = 0; index < 11; index++) {
      attempts.push(await request(app).post("/api/public/storefront/orders/status")
        .send({ token: String(index).padStart(64, "a") }));
    }
    expect(attempts.slice(0, 10).every(response => response.status === 404)).toBe(true);
    expect(attempts[10]!.status).toBe(429);
    expect(query).toHaveBeenCalledTimes(10);
    expect(attempts.every(response => JSON.stringify(response.body).indexOf("buyerContact") < 0)).toBe(true);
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

  it("does not expose buyer receipt downloads when private storage is unavailable", async () => {
    const query = vi.fn();
    const fetcher = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool,
        { receiptStorage: null, fetcher: fetcher as unknown as typeof fetch }
      )
    });
    const response = await request(app)
      .get("/api/public/storefront/orders/receipt-evidence/00000000-0000-4000-8000-000000000003")
      .set("Authorization", "Bearer " + "b".repeat(64));
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "private_receipt_storage_not_configured" });
    expect(query).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

});