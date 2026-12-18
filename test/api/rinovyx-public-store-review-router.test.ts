import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createApiApp } from "../../src/api/app.js";
import { createRinovyxPublicStoreReviewRouter } from "../../src/api/rinovyx-public-store-review-router.js";

describe("RINOVYX verified-purchase review API", () => {
  it("requires the buyer to attest direct payment at physical handoff before confirming delivery", async () => {
    const token = "d".repeat(64);
    const orderId = "00000000-0000-4000-8000-000000000099";
    const query = vi.fn().mockResolvedValue({ rows: [{ order_id: orderId }] });
    const app = createApiApp({ publicRouter: createRinovyxPublicStoreReviewRouter({ query } as unknown as Pool) });

    const missingAttestation = await request(app)
      .post("/api/public/storefront/orders/confirm-delivery")
      .set("Authorization", `Bearer ${token}`)
      .send({});
    expect(missingAttestation.status).toBe(400);
    expect(query).not.toHaveBeenCalled();

    const confirmed = await request(app)
      .post("/api/public/storefront/orders/confirm-delivery")
      .set("Authorization", `Bearer ${token}`)
      .send({ buyerConfirmsPaymentToSeller: true });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe("buyer_confirmed_physical_receipt");
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_confirm_public_order_receipt");
    expect(query.mock.calls[0]?.[1]?.[0]).toEqual(createHash("sha256").update(token, "utf8").digest());
  });

  it("hashes the buyer receipt token and accepts only server-derived pending reviews", async () => {
    const token = "a".repeat(64);
    const review = { reviewId: "00000000-0000-4000-8000-000000000001", state: "pending" };
    const query = vi.fn().mockResolvedValue({ rows: [{ review }] });
    const app = createApiApp({ publicRouter: createRinovyxPublicStoreReviewRouter({ query } as unknown as Pool) });

    const response = await request(app)
      .post("/api/public/storefront/orders/reviews")
      .set("Authorization", `Bearer ${token}`)
      .send({
        productQuality: 5, listingAccuracy: 4, deliveryPunctuality: 3,
        sellerCommunication: 5, comment: "بسته‌بندی مناسب بود."
      });

    expect(response.status).toBe(201);
    expect(response.body.review).toEqual(review);
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_submit_store_review");
    expect(query.mock.calls[0]?.[1]?.[0]).toEqual(createHash("sha256").update(token).digest());
    expect(query.mock.calls[0]?.[1]?.[0]).not.toBe(token);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
  });

  it("rejects caller-supplied verified-purchase flags and unsafe review content", async () => {
    const query = vi.fn();
    const app = createApiApp({ publicRouter: createRinovyxPublicStoreReviewRouter({ query } as unknown as Pool) });
    const response = await request(app)
      .post("/api/public/storefront/orders/reviews")
      .set("Authorization", `Bearer ${"b".repeat(64)}`)
      .send({
        productQuality: 5, listingAccuracy: 5, deliveryPunctuality: 5,
        sellerCommunication: 5,
        comment: "تماس با من https://example.com"
      });
    expect(response.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects bare contact domains, phone numbers, and bidi control characters", async () => {
    const query = vi.fn();
    const app = createApiApp({ publicRouter: createRinovyxPublicStoreReviewRouter({ query } as unknown as Pool) });
    const comments = ["پیام در instagram.com", "شماره من +989120001234", "متن" + String.fromCharCode(0x202e) + "وارونه"];
    for (const comment of comments) {
      const response = await request(app)
        .post("/api/public/storefront/orders/reviews")
        .set("Authorization", `Bearer ${"e".repeat(64)}`)
        .send({
          productQuality: 5, listingAccuracy: 5, deliveryPunctuality: 5,
          sellerCommunication: 5, comment
        });
      expect(response.status).toBe(400);
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("does not publish an order with an active complaint or a duplicate review", async () => {
    for (const result of [{ error: "order_case_open" }, { error: "review_already_submitted" }]) {
      const query = vi.fn().mockResolvedValue({ rows: [{ review: result }] });
      const app = createApiApp({ publicRouter: createRinovyxPublicStoreReviewRouter({ query } as unknown as Pool) });
      const response = await request(app)
        .post("/api/public/storefront/orders/reviews")
        .set("Authorization", `Bearer ${"c".repeat(64)}`)
        .send({
          productQuality: 2, listingAccuracy: 2, deliveryPunctuality: 1,
          sellerCommunication: 2
        });
      expect(response.status).toBe(409);
    }
  });

  it("returns no overall rating before three published reviews", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockResolvedValue({ rows: [{
      store_reviews: {
        aggregate: {
          review_count: 2, overall: "4.50", product_quality: "5.00",
          listing_accuracy: "4.00", delivery_punctuality: "4.00", seller_communication: "5.00"
        },
        reviews: []
      }
    }] });
    const app = createApiApp({ publicRouter: createRinovyxPublicStoreReviewRouter({ query } as unknown as Pool) });
    const response = await request(app).get("/api/public/storefront/reviews").set("Host", "atelier.rinovyx.ir");
    expect(response.status).toBe(200);
    expect(response.body.aggregate.count).toBe(2);
    expect(response.body.aggregate.overall).toBeNull();
    expect(response.body.aggregate.enoughReviews).toBe(false);
  });

  it("queues structured reports without accepting free-form reporter data", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ reported: true }] });
    const app = createApiApp({ publicRouter: createRinovyxPublicStoreReviewRouter({ query } as unknown as Pool) });
    const response = await request(app)
      .post("/api/public/storefront/reviews/00000000-0000-4000-8000-000000000001/reports")
      .send({ reasonCode: "personal_information" });
    expect(response.status).toBe(202);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_report_store_review");
  });
});
