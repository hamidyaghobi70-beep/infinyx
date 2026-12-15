import { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApiApp } from "../../src/api/app.js";
import { parseRinovyxPublicMarketingDraftInput } from "../../src/api/rinovyx-public-agentic-api-router.js";

const valid = {
  product: {
    name: "مانتو کتان",
    description: "مانتو کتان سبک با آستین بلند",
    category: "apparel",
    attributes: [
      { name: "جنس", value: "کتان" },
      { name: "رنگ", value: "سبز زیتونی" }
    ]
  },
  channel: "instagram",
  goal: "consideration",
  persona: "hana",
  language: "fa",
  variants: 3
};

describe("RINOVYX public marketing API request contract", () => {
  it("accepts a bounded Persian product draft request", () => {
    expect(parseRinovyxPublicMarketingDraftInput(valid)).toMatchObject({
      product: { name: "مانتو کتان", category: "apparel", priceProvided: false },
      channel: "instagram",
      goal: "consideration",
      persona: "hana",
      variants: 3
    });
  });

  it("records but does not promote caller-supplied price to trusted context", () => {
    const parsed = parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: {
        ...valid.product,
        price: { amount: 1250000, currency: "IRR" }
      }
    });
    expect(parsed?.product.priceProvided).toBe(true);
    expect(parsed?.product).not.toHaveProperty("price");
  });

  it("rejects tenant IDs, product IDs, and unknown fields from callers", () => {
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, tenantId: "other-tenant" })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, productId: "00000000-0000-4000-8000-000000000001" })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: { ...valid.product, verified: true }
    })).toBeNull();
  });

  it("rejects unsupported language, channel, persona and goal", () => {
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, language: "en" })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, channel: "tiktok" })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, persona: "system" })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, goal: "guaranteed_sales" })).toBeNull();
  });

  it("bounds and validates product attributes", () => {
    expect(parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: { ...valid.product, attributes: Array.from({ length: 41 }, () => ({ name: "جنس", value: "کتان" })) }
    })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: { ...valid.product, attributes: [{ name: "جنس", value: 42 }] }
    })).toBeNull();
  });

  it("rejects malformed or ambiguous price data even though price is not used", () => {
    expect(parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: { ...valid.product, price: { amount: -1, currency: "IRR" } }
    })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: { ...valid.product, price: { amount: 100, currency: "usd", extra: true } }
    })).toBeNull();
  });

  it("authenticates before parsing the bounded public API request body", async () => {
    const middleware = Router();
    middleware.use((req, res, next) => {
      if (req.get("authorization") !== "Bearer test-key") {
        res.status(401).json({ error: "unauthorized" });
        return;
      }
      next();
    });
    const router = Router();
    router.post("/marketing/drafts", (_req, res) => res.status(200).json({ ok: true }));
    const app = createApiApp({ agenticPublicApi: { middleware, router } });

    const unauthenticated = await request(app)
      .post("/v1/marketing/drafts")
      .set("Content-Type", "application/json")
      .send("{" + "x".repeat(40_000) + "}");
    expect(unauthenticated.status).toBe(401);

    const oversized = await request(app)
      .post("/v1/marketing/drafts")
      .set("Authorization", "Bearer test-key")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ value: "x".repeat(40_000) }));
    expect(oversized.status).toBe(413);
  });

  it("defaults persona and variants without inventing product facts", () => {
    const parsed = parseRinovyxPublicMarketingDraftInput({
      product: { name: "محصول آزمایشی" },
      channel: "website",
      goal: "awareness"
    });
    expect(parsed).toMatchObject({ persona: "hana", variants: 3, product: { description: null, category: null, attributes: [] } });
  });
});
