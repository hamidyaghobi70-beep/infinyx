import { createHash, randomUUID } from "node:crypto";
import express, { type Router } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createRinovyxPublicReviewRouter, createRinovyxSellerReviewRouter } from "../../src/api/rinovyx-review-router.js";
import { createPlatformReviewModerationRouter } from "../../src/api/platform-review-moderation-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const userId = "00000000-0000-4000-8000-000000000001";
const reviewId = "00000000-0000-4000-8000-000000000011";
const token = "a".repeat(64);

async function makeApp(router: Router, authenticated = false) {
  const app = express();
  if (authenticated) {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-review-router-test", userId
    });
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
  }
  app.use(express.json());
  app.use(router);
  return app;
}

describe("RINOVYX order review API boundaries", () => {
  it("serves public reviews without exposing aggregate ratings below the minimum count", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ result: { aggregate: { status: "minimum_count_not_met", minimumCount: 5 }, reviews: [] } }]
    });
    const app = await makeApp(createRinovyxPublicReviewRouter({ query } as unknown as Pool));
    const response = await request(app).get("/api/public/storefront/reviews/atelier");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.aggregate.status).toBe("minimum_count_not_met");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_list_public_store_reviews($1,20) AS result", ["atelier"]
    );
  });

  it("rejects malformed public review slugs and review payloads before database access", async () => {
    const query = vi.fn();
    const app = await makeApp(createRinovyxPublicReviewRouter({ query } as unknown as Pool));
    const slug = await request(app).get("/api/public/storefront/reviews/bad_slug");
    expect(slug.status).toBe(400);
    const submit = await request(app).post("/api/public/storefront/orders/reviews")
      .set("Authorization", "Bearer " + token)
      .send({ productQuality: 6, descriptionAccuracy: 5, sellerCommunication: 5,
        deliveryExperience: 5, reviewText: "bad", idempotencyKey: "bad" });
    expect(submit.status).toBe(400);
    const whitespaceReview = await request(app).post("/api/public/storefront/orders/reviews")
      .set("Authorization", "Bearer " + token)
      .send({ productQuality: 5, descriptionAccuracy: 5, sellerCommunication: 5,
        deliveryExperience: 5, reviewText: "   ", idempotencyKey: "buyer-review:" + randomUUID() });
    expect(whitespaceReview.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("hashes the buyer review token before invoking the database capability", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ result: { status: "submitted", reviewId, replayed: false } }]
    });
    const app = await makeApp(createRinovyxPublicReviewRouter({ query } as unknown as Pool));
    const body = {
      productQuality: 5, descriptionAccuracy: 4, sellerCommunication: 5,
      deliveryExperience: 4, reviewText: "تجربه خوبی بود",
      idempotencyKey: "buyer-review:" + randomUUID()
    };
    const response = await request(app).post("/api/public/storefront/orders/reviews")
      .set("Authorization", "Bearer " + token).send(body);
    expect(response.status).toBe(201);
    expect(response.body.review.reviewId).toBe(reviewId);
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_submit_order_review($1::bytea,$2::integer,$3::integer,$4::integer,$5::integer,$6::text,$7::text) AS result",
      [createHash("sha256").update(token, "utf8").digest(), 5, 4, 5, 4, "تجربه خوبی بود", body.idempotencyKey]
    );
  });

  it("hashes the confirmed buyer token before recording a public review report", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ result: { status: "reported", replayed: false } }]
    });
    const app = await makeApp(createRinovyxPublicReviewRouter({ query } as unknown as Pool));
    const body = {
      reasonCode: "spam",
      idempotencyKey: "buyer-review-report:" + randomUUID()
    };
    const response = await request(app)
      .post("/api/public/storefront/orders/reviews/" + reviewId + "/report")
      .set("Authorization", "Bearer " + token)
      .send(body);
    expect(response.status).toBe(201);
    expect(response.body.report.status).toBe("reported");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_report_public_order_review($1::bytea,$2::uuid,$3::text,$4::text) AS result",
      [createHash("sha256").update(token, "utf8").digest(), reviewId, "spam", body.idempotencyKey]
    );
  });

  it("returns a successful replay status for an idempotent public review report", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ result: { status: "reported", replayed: true } }]
    });
    const app = await makeApp(createRinovyxPublicReviewRouter({ query } as unknown as Pool));
    const response = await request(app)
      .post("/api/public/storefront/orders/reviews/" + reviewId + "/report")
      .set("Authorization", "Bearer " + token)
      .send({ reasonCode: "spam", idempotencyKey: "buyer-review-report:" + randomUUID() });
    expect(response.status).toBe(200);
    expect(response.body.report).toMatchObject({ status: "reported", replayed: true });
  });

  it("requires authentication for seller review access and platform moderation", async () => {
    const pool = { connect: async () => { throw new Error("database must not be accessed"); }, query: async () => { throw new Error("database must not be accessed"); } };
    const sellerApp = await makeApp(createRinovyxSellerReviewRouter(pool as unknown as Pool));
    const seller = await request(sellerApp).get("/store/reviews").query({ tenantId: "tenant-a" });
    expect(seller.status).toBe(401);

    const platformApp = await makeApp(createPlatformReviewModerationRouter(pool as unknown as Pool));
    const moderation = await request(platformApp).post("/customer-reviews/" + reviewId + "/moderate")
      .send({ action: "hide", reason: "contains personal information" });
    expect(moderation.status).toBe(401);
  });

  it("records a durable denial before hiding the platform review queue from unauthorized staff", async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "permission_missing" }] };
        return { rows: [] };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client) };
    const app = await makeApp(createPlatformReviewModerationRouter(pool as unknown as Pool), true);
    const response = await request(app).get("/customer-reviews");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "platform_resource_not_found" });
    expect(client.query).toHaveBeenCalledWith(
      "SELECT public.platform_record_review_authorization_denial($1::uuid,$2::text,$3::uuid)",
      [userId, "permission_missing", expect.any(String)]
    );
    expect(client.query).toHaveBeenCalledWith("COMMIT");
    expect(client.release).toHaveBeenCalled();
  });

  it("rejects malformed moderation actions before database access", async () => {
    const pool = { connect: async () => { throw new Error("database must not be accessed"); } };
    const app = await makeApp(createPlatformReviewModerationRouter(pool as unknown as Pool), true);
    const response = await request(app).post("/customer-reviews/not-a-uuid/moderate")
      .send({ action: "delete", reason: "not allowed" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_review_moderation_request" });
  });
});
