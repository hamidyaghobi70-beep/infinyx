import { createHash } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import { resolveRinovyxStorefrontSlug } from "../core/rinovyx-storefront-host.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const REASONS = new Set(["abuse", "personal_information", "irrelevant", "suspected_fake", "other"]);
const MAX_COMMENT_LENGTH = 2000;

function setPrivateHeaders(response: Response): void {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Content-Type-Options", "nosniff");
}

function parseReviewBody(value: unknown): {
  quality: number; accuracy: number; punctuality: number; communication: number; comment: string | null;
} | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const allowed = new Set(["productQuality", "listingAccuracy", "deliveryPunctuality", "sellerCommunication", "comment"]);
  if (Object.keys(body).some(key => !allowed.has(key)) ||
      !Number.isInteger(body.productQuality) || (body.productQuality as number) < 1 || (body.productQuality as number) > 5 ||
      !Number.isInteger(body.listingAccuracy) || (body.listingAccuracy as number) < 1 || (body.listingAccuracy as number) > 5 ||
      !Number.isInteger(body.deliveryPunctuality) || (body.deliveryPunctuality as number) < 1 || (body.deliveryPunctuality as number) > 5 ||
      !Number.isInteger(body.sellerCommunication) || (body.sellerCommunication as number) < 1 || (body.sellerCommunication as number) > 5) return null;
  let comment: string | null = null;
  if (body.comment !== undefined && body.comment !== null) {
    if (typeof body.comment !== "string") return null;
    comment = body.comment.trim();
    if (comment.length < 1 || comment.length > MAX_COMMENT_LENGTH || CONTROL.test(comment)) return null;
    if (/(https?:\/\/|www\.|(?:[a-z0-9_-]+\.)+(?:com|ir|net|org|co|me|io|app|shop)\b|(?:\+?\d[\d\s().-]{7,}\d))/iu.test(comment)) return null;
  }
  return {
    quality: body.productQuality as number,
    accuracy: body.listingAccuracy as number,
    punctuality: body.deliveryPunctuality as number,
    communication: body.sellerCommunication as number,
    comment
  };
}

/** Public buyer-token review intake and published-review display. */
export function createRinovyxPublicStoreReviewRouter(pool: Pool): Router {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const router = Router();
  const submitLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "review_submission_rate_limited" })
  });
  const readLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "review_read_rate_limited" })
  });
  const reportLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "review_report_rate_limited" })
  });

  router.post("/api/public/storefront/orders/confirm-delivery", submitLimit, (request: Request, response: Response): void => {
    setPrivateHeaders(response);
    const token = /^Bearer ([a-f0-9]{64})$/u.exec(request.get("authorization") ?? "")?.[1];
    const body = request.body as Record<string, unknown> | null;
    if (!token || !body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 || body.buyerConfirmsPaymentToSeller !== true) {
      response.status(400).json({ error: "buyer_delivery_and_payment_confirmation_required" }); return;
    }
    const tokenHash = createHash("sha256").update(token, "utf8").digest();
    void pool.query<{ order_id: string | null }>(
      "SELECT public.rinovyx_confirm_public_order_receipt($1::bytea) AS order_id",
      [tokenHash]
    ).then(result => {
      const orderId = result.rows[0]?.order_id;
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        response.status(409).json({ error: "delivery_confirmation_not_available" }); return;
      }
      response.status(200).json({ status: "buyer_confirmed_physical_receipt" });
    }).catch(() => response.status(503).json({ error: "delivery_confirmation_unavailable" }));
  });

  router.post("/api/public/storefront/orders/reviews", submitLimit, (request: Request, response: Response): void => {
    setPrivateHeaders(response);
    const token = /^Bearer ([a-f0-9]{64})$/u.exec(request.get("authorization") ?? "")?.[1];
    const review = parseReviewBody(request.body);
    if (!token || !review) {
      response.status(400).json({ error: "invalid_review_submission" });
      return;
    }
    const tokenHash = createHash("sha256").update(token, "utf8").digest();
    void pool.query<{ review: Record<string, unknown> | null }>(
      "SELECT public.rinovyx_submit_store_review($1::bytea,$2::integer,$3::integer,$4::integer,$5::integer,$6::text) AS review",
      [tokenHash, review.quality, review.accuracy, review.punctuality, review.communication, review.comment]
    ).then(result => {
      const created = result.rows[0]?.review ?? null;
      if (!created) { response.status(404).json({ error: "eligible_order_not_found" }); return; }
      if (created.error === "order_case_open") {
        response.status(409).json({ error: "order_case_open" }); return;
      }
      if (created.error === "review_already_submitted") {
        response.status(409).json({ error: "review_already_submitted" }); return;
      }
      if (typeof created.reviewId !== "string" || created.state !== "pending") {
        response.status(404).json({ error: "eligible_order_not_found" }); return;
      }
      response.status(201).json({ review: created });
    }).catch(() => response.status(503).json({ error: "review_submission_unavailable" }));
  });

  router.get("/api/public/storefront/reviews", readLimit, (request: Request, response: Response): void => {
    setPrivateHeaders(response);
    const slug = resolveRinovyxStorefrontSlug(request.get("host"), process.env.RINOVYX_BASE_DOMAIN);
    if (!slug) { response.status(404).json({ error: "storefront_not_found" }); return; }
    const rawLimit = request.query.limit;
    const rawOffset = request.query.offset;
    const limit = rawLimit === undefined ? 20 : Number(rawLimit);
    const offset = rawOffset === undefined ? 0 : Number(rawOffset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50 ||
        !Number.isInteger(offset) || offset < 0 || offset > 5000) {
      response.status(400).json({ error: "invalid_review_pagination" }); return;
    }
    void pool.query<{ store_reviews: Record<string, unknown> | null }>(
      "SELECT public.rinovyx_get_public_store_reviews($1::text,$2::integer,$3::integer) AS store_reviews",
      [slug, limit, offset]
    ).then(result => {
      const data = result.rows[0]?.store_reviews ?? null;
      if (!data || typeof data !== "object") { response.status(404).json({ error: "storefront_not_found" }); return; }
      const aggregate = data.aggregate && typeof data.aggregate === "object"
        ? data.aggregate as Record<string, unknown> : {};
      const count = Number(aggregate.review_count ?? 0);
      response.status(200).json({
        aggregate: {
          count,
          overall: count >= 3 ? aggregate.overall ?? null : null,
          productQuality: count ? aggregate.product_quality : null,
          listingAccuracy: count ? aggregate.listing_accuracy : null,
          deliveryPunctuality: count ? aggregate.delivery_punctuality : null,
          sellerCommunication: count ? aggregate.seller_communication : null,
          enoughReviews: count >= 3
        },
        reviews: Array.isArray(data.reviews) ? data.reviews : [],
        pagination: { limit, offset }
      });
    }).catch(() => response.status(503).json({ error: "store_reviews_unavailable" }));
  });

  router.post("/api/public/storefront/reviews/:reviewId/reports", reportLimit, (request: Request, response: Response): void => {
    setPrivateHeaders(response);
    const reviewId = request.params.reviewId;
    const body = request.body as Record<string, unknown> | null;
    if (typeof reviewId !== "string" || !UUID.test(reviewId) || !body ||
        typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 || typeof body.reasonCode !== "string" ||
        !REASONS.has(body.reasonCode)) {
      response.status(400).json({ error: "invalid_review_report" }); return;
    }
    void pool.query<{ reported: boolean }>(
      "SELECT public.rinovyx_report_store_review($1::uuid,$2::text) AS reported",
      [reviewId, body.reasonCode]
    ).then(result => {
      if (result.rows[0]?.reported !== true) { response.status(404).json({ error: "review_not_found" }); return; }
      response.status(202).json({ status: "report_received" });
    }).catch(() => response.status(503).json({ error: "review_report_unavailable" }));
  });

  return router;
}
