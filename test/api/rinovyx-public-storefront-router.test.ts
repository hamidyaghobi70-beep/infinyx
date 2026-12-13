import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import request from "supertest";
import type { Pool } from "pg";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createApiApp } from "../../src/api/app.js";
import { createPrivateObjectStorage } from "../../src/storage/private-object-storage.js";

describe("RINOVYX public storefront host routing", () => {
  afterEach(() => {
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
    expect(response.text).toContain("RINOVYX پرداخت خرید را دریافت یا پردازش نمی‌کند");
    expect(response.text).toContain("تنظیمات حریم خصوصی");
    expect(response.text).toContain("موافقت با تحلیل بازدید");
    expect(response.text).toContain("عدم موافقت");
    expect(response.text).toContain("تنظیمات حریم خصوصی");
    expect(response.text).toContain("removeItem(visitorKeyName)");
    expect(response.text).not.toContain("order-form");
    expect(response.text).not.toContain('name="phone"');
    expect(response.text).toContain("مبلغ کالا را مستقیم به فروشنده بپردازید");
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

  it("fails closed for storefront orders until mediated checkout is ready", async () => {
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
        email: "buyer@example.com",
        items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }]
      });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "mediated_checkout_not_ready" });
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects an empty order request while mediated checkout is unavailable", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders")
      .set("Host", "atelier.rinovyx.ir")
      .send({});

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "mediated_checkout_not_ready" });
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

  it("returns privacy-minimized order status using a bearer token without exposing buyer contact details", async () => {
    const order = {
      orderId: "00000000-0000-4000-8000-000000000001",
      status: "confirmed",
      fulfillmentStatus: "preparing",
      currencyCode: "IRR",
      totalMinorUnits: "1200000",
      items: [{ productName: "Handmade item", quantity: 1, lineTotalMinorUnits: "1200000", currencyCode: "IRR" }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ order_status: order }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const token = "b".repeat(64);
    const response = await request(app)
      .post("/api/public/storefront/orders/status")
      .send({ token });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ order });
    expect(response.body.order).not.toHaveProperty("buyerName");
    expect(response.body.order).not.toHaveProperty("buyerEmail");
    expect(response.body.order).not.toHaveProperty("buyerPhone");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_public_order_status($1::bytea) AS order_status",
      [expect.any(Buffer)]
    );
    expect(query.mock.calls[0]?.[1]?.[0]).not.toEqual(Buffer.from(token, "utf8"));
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

  it("rate-limits buyer order status token attempts before database lookup", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ order_status: null }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const attempts = await Promise.all(Array.from({ length: 11 }, (_, index) =>
      request(app).post("/api/public/storefront/orders/status").send({ token: String(index).padStart(64, "a") })
    ));
    expect(attempts.slice(0, 10).every(response => response.status === 404)).toBe(true);
    expect(attempts[10]?.status).toBe(429);
    expect(attempts[10]?.body).toEqual({ error: "order_status_rate_limited" });
    expect(query).toHaveBeenCalledTimes(10);
    expect(attempts[10]?.headers["ratelimit-limit"]).toBe("10");
  });

  it("rate-limits buyer receipt confirmation attempts before database lookup", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockResolvedValue({ rows: [{ order_id: null }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const attempts = await Promise.all(Array.from({ length: 6 }, (_, index) =>
      request(app).post("/api/public/storefront/orders/confirm-receipt")
        .set("Host", "atelier.rinovyx.ir")
        .send({ token: String(index).padStart(64, "b") })
    ));
    expect(attempts.slice(0, 5).every(response => response.status === 404)).toBe(true);
    expect(attempts[5]?.status).toBe(429);
    expect(attempts[5]?.body).toEqual({ error: "receipt_confirmation_rate_limited" });
    expect(query).toHaveBeenCalledTimes(5);
    expect(attempts[5]?.headers["ratelimit-limit"]).toBe("5");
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

  it("uploads buyer receipt bytes privately, verifies the stored object, then records unverified evidence", async () => {
    const orderId = "00000000-0000-4000-8000-000000000001";
    const evidenceId = "00000000-0000-4000-8000-000000000003";
    const token = "c".repeat(64);
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ order_status: { orderId, status: "confirmed" } }] })
      .mockResolvedValueOnce({ rows: [{ evidence_id: evidenceId }] });
    const fetcherMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT") return new Response(null, { status: 200 });
      if (init?.method === "HEAD") return new Response(null, {
        status: 200,
        headers: { "content-length": String(bytes.length), "content-type": "image/png", "x-amz-meta-sha256": createHash("sha256").update(bytes).digest("hex") }
      });
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return new Response(null, { status: 405 });
    });
    const fetcher = fetcherMock as unknown as typeof fetch;
    const receiptStorage = createPrivateObjectStorage({
      endpoint: "https://storage.example.test", bucket: "private-assets",
      accessKeyId: "test-access", secretAccessKey: "test-secret", region: "eu-central-1"
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool,
        { receiptStorage, fetcher }
      )
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/receipt-evidence")
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", "image/png")
      .send(bytes);

    expect(response.status).toBe(202);
    expect(response.body).toEqual({ evidenceId, status: "submitted_unverified" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(fetcherMock).toHaveBeenCalledTimes(2);
    expect((fetcherMock.mock.calls[0]?.[1] as RequestInit).method).toBe("PUT");
    expect((fetcherMock.mock.calls[1]?.[1] as RequestInit).method).toBe("HEAD");
    expect(query).toHaveBeenNthCalledWith(
      1,
      "SELECT public.rinovyx_get_public_order_status($1::bytea) AS order_status",
      [expect.any(Buffer)]
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      "SELECT public.rinovyx_record_buyer_receipt_evidence($1::bytea, $2, $3, $4::bigint, $5::bytea)::text AS evidence_id",
      [expect.any(Buffer), expect.stringMatching(/^buyer-receipts\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/u), "image/png", bytes.length, expect.any(Buffer)]
    );
    expect(response.body.status).not.toBe("verified");
  });

  it("does not record receipt metadata when the provider HEAD verification mismatches", async () => {
    const orderId = "00000000-0000-4000-8000-000000000001";
    const token = "d".repeat(64);
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const query = vi.fn().mockResolvedValue({ rows: [{ order_status: { orderId, status: "confirmed" } }] });
    const fetcherMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT") return new Response(null, { status: 200 });
      if (init?.method === "HEAD") return new Response(null, {
        status: 200,
        headers: { "content-length": String(bytes.length + 1), "content-type": "image/png", "x-amz-meta-sha256": createHash("sha256").update(bytes).digest("hex") }
      });
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return new Response(null, { status: 405 });
    });
    const fetcher = fetcherMock as unknown as typeof fetch;
    const receiptStorage = createPrivateObjectStorage({
      endpoint: "https://storage.example.test", bucket: "private-assets",
      accessKeyId: "test-access", secretAccessKey: "test-secret", region: "eu-central-1"
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool,
        { receiptStorage, fetcher }
      )
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/receipt-evidence")
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", "image/png")
      .send(bytes);

    expect(response.status).toBe(502);
    expect(response.body).toEqual({ error: "private_receipt_object_verification_failed" });
    expect(fetcherMock).toHaveBeenCalledTimes(3);
    expect((fetcherMock.mock.calls[2]?.[1] as RequestInit).method).toBe("DELETE");
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("returns receipt status and a short-lived private download URL only to the buyer token bound to that evidence", async () => {
    const evidenceId = "00000000-0000-4000-8000-000000000003";
    const token = "e".repeat(64);
    const objectKey = "buyer-receipts/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000004";
    const evidence = {
      evidenceId, objectKey, status: "submitted", contentType: "image/png", byteSize: 128,
      submittedAt: "2026-12-13T08:00:00.000Z",
      history: [{ eventType: "submitted", occurredAt: "2026-12-13T08:00:00.000Z" }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ evidence }] });
    const receiptStorage = createPrivateObjectStorage({
      endpoint: "https://storage.example.test", bucket: "private-assets",
      accessKeyId: "test-access", secretAccessKey: "test-secret", region: "eu-central-1"
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter(
        { query } as unknown as Pool, { receiptStorage }
      )
    });
    const response = await request(app)
      .get("/api/public/storefront/orders/receipt-evidence/" + evidenceId)
      .set("Authorization", "Bearer " + token);
    expect(response.status).toBe(200);
    expect(response.body.evidence).toEqual({
      evidenceId, status: "submitted", contentType: "image/png", byteSize: 128,
      submittedAt: "2026-12-13T08:00:00.000Z",
      history: [{ eventType: "submitted", occurredAt: "2026-12-13T08:00:00.000Z" }]
    });
    expect(response.body.evidence).not.toHaveProperty("objectKey");
    expect(response.body.downloadUrl).toMatch(/^https:\/\/storage\.example\.test\//u);
    expect(response.body.downloadExpiresAt).toBeTruthy();
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_buyer_receipt_evidence($1::bytea, $2::uuid) AS evidence",
      [expect.any(Buffer), evidenceId]
    );
    expect(query.mock.calls[0]?.[1]?.[0]).not.toEqual(Buffer.from(token, "utf8"));
  });

  it("rejects malformed receipt evidence access tokens and identifiers before database access", async () => {
    const query = vi.fn();
    const app = createApiApp({ publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool) });
    const response = await request(app)
      .get("/api/public/storefront/orders/receipt-evidence/not-a-uuid")
      .set("Authorization", "Bearer " + "f".repeat(64));
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_buyer_receipt_evidence_request" });
    expect(query).not.toHaveBeenCalled();
  });

});