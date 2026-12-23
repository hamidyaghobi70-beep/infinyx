import { createHash } from "node:crypto";
import { Script } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createApiApp } from "../../src/api/app.js";
import { encryptSellerReceivingDetails } from "../../src/security/rinovyx-seller-bank-details-encryption.js";
import { encryptBuyerContactField } from "../../src/security/rinovyx-buyer-contact-encryption.js";

describe("RINOVYX public storefront host routing", () => {
  beforeEach(() => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a).toString("base64");
    process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY = Buffer.alloc(32, 0x33).toString("base64");
  });

  afterEach(() => {
    delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
    delete process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY;
    delete process.env.RINOVYX_BASE_DOMAIN;
    delete process.env.RINOVYX_GROWTH_VISITOR_HMAC_KEY;
    vi.restoreAllMocks();
  });

  it("renders storefront marketplace navigation from the configured base domain", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "staging.rinovyx.example";
    const storefront = {
      slug: "atelier",
      name: "Atelier",
      businessDescription: "Handmade products",
      businessCity: "تهران",
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      products: [{
        productId: "00000000-0000-4000-8000-000000000002",
        name: "Handmade item",
        description: "Local craft",
        categoryCode: "home_kitchen_decor",
        priceMinorUnits: "1200000",
        currencyCode: "IRR",
        currencyMinorUnitExponent: 0
      }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ storefront }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .get("/")
      .set("Host", "atelier.staging.rinovyx.example");

    expect(response.status).toBe(200);
    expect(response.text.match(/https:\/\/staging\.rinovyx\.example\/marketplace/gu)).toHaveLength(3);
    expect(response.text).toContain('class="marketplace-invite"');
    expect(response.text).toContain("شاید چیزی که دنبالش بودی، توی یه فروشگاه دیگه منتظرته!");
    expect(response.text).toContain('aria-label="کشف فروشگاه‌ها و محصولات در بازارچه RINOVYX"');
    expect(response.text).not.toContain("https://rinovyx.ir/marketplace");
  });

  it("discloses encrypted seller receiving details only through the accepted buyer order token", async () => {
    const token = "a".repeat(64);
    const encrypted = encryptSellerReceivingDetails({
      method: "card_to_card",
      accountHolderName: "Seller Example",
      cardNumber: "6037999309248265",
      iban: null
    });
    const query = vi.fn().mockResolvedValue({
      rows: [{
        instructions: {
          status: "available",
          method: "card_to_card",
          accountHolderNameCiphertext: encrypted.accountHolderNameCiphertext,
          cardNumberCiphertext: encrypted.cardNumberCiphertext,
          ibanCiphertext: null,
          cardLastFour: encrypted.cardLastFour,
          ibanLastFour: null,
          sourceSettingsVersion: "1"
        }
      }]
    });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .post("/api/public/storefront/orders/payment-instructions")
      .send({ token });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.body).toEqual({
      instructions: {
        method: "card_to_card",
        accountHolderName: "Seller Example",
        cardNumber: "6037999309248265",
        cardLastFour: "8265"
      }
    });
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_buyer_seller_receiving_instructions($1::bytea) AS instructions",
      [createHash("sha256").update(token, "utf8").digest()]
    );
  });

  it("rejects malformed buyer payment-instruction tokens before database access", async () => {
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });
    const response = await request(app)
      .post("/api/public/storefront/orders/payment-instructions")
      .send({ token: "not-a-token" });

    expect(response.status).toBe(400);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).not.toHaveBeenCalled();
  });

  it("renders a canonical product detail page only for a product in a published storefront", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const productId = "00000000-0000-4000-8000-000000000002";
    const storefront = {
      slug: "atelier",
      name: "Atelier",
      businessDescription: "Handmade products",
      businessCity: "تهران",
      publicBusinessEmail: "hello@example.com",
      publicBusinessPhone: "+989121234567",
      websiteUrl: "https://atelier.example.com",
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      products: [
        { productId, name: "Handmade item", description: "Local craft", categoryCode: "home_kitchen_decor", priceMinorUnits: "1200000", currencyCode: "IRR", currencyMinorUnitExponent: 0 },
        { productId: "00000000-0000-4000-8000-000000000003", name: "Second item", description: "Another craft", priceMinorUnits: "900000", currencyCode: "IRR", currencyMinorUnitExponent: 0 }
      ]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ storefront }] });
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app)
      .get("/products/" + productId)
      .set("Host", "atelier.rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.text).toContain("<title>Handmade item | Atelier</title>");
    expect(response.text).toContain("شهر فروشگاه: تهران");
    expect(response.text).toContain('class="store-topbar"');
    expect(response.text).toContain('src="/assets/rinovyx-official-logo.webp"');
    expect(response.text).toContain('id="store-product-search"');
    expect(response.text).toContain('id="store-product-grid"');
    expect(response.text).not.toContain('href="tel:+989121234567"');
    expect(response.text).not.toContain('href="mailto:hello@example.com"');
    expect(response.text).not.toContain('href="https://atelier.example.com"');
    expect(response.text).toContain("Handmade item");
    expect(response.text).toContain("Local craft");
    expect(response.text).toContain("خانه، آشپزخانه و دکوراسیون");
    expect(response.text).toContain('class="detail-nav"');
