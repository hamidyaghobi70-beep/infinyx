import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { authorizePlatformPermission } from "../security/platform-authorization.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const REASONS = new Set(["content_acceptable","personal_information","abuse","irrelevant","suspected_fake","other"]);
const ACTIONS = new Set(["publish","hide","reject"]);

async function platformTransaction<T>(
  pool: Pool, request: Request, response: Response,
  execute: (client: PoolClient, actorUserId: string) => Promise<T>
): Promise<T | null> {
  const principal = getAuthenticatedPrincipal(request);
  if (!principal) { response.status(401).json({ error: "unauthorized" }); return null; }
  let client: PoolClient;
  try { client = await pool.connect(); }
  catch { response.status(503).json({ error: "platform_review_service_unavailable" }); return null; }
  let open = false;
  try {
    await client.query("BEGIN"); open = true;
    await client.query("SELECT set_config('app.tenant_id', '', true)");
    await client.query("SELECT set_config('app.user_id', $1, true)", [principal.userId]);
    const decision = await authorizePlatformPermission(client, principal, "platform.rinovyx.reviews.moderate");
    if (!decision.allowed) {
      await client.query("COMMIT"); open = false;
      response.status(404).json({ error: "platform_resource_not_found" });
      return null;
    }
    const result = await execute(client, principal.userId);
    await client.query("COMMIT"); open = false;
    return result;
  } catch {
    if (open) {
      try { await client.query("ROLLBACK"); open = false; } catch { /* release as broken */ }
    }
    response.status(503).json({ error: "platform_review_service_unavailable" });
    return null;
  } finally {
    client.release(open ? new Error("Uncertain platform review transaction") : undefined);
  }
}

/** Platform moderation requires an explicitly assigned platform review-moderator role. */
export function createRinovyxPlatformReviewRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();

  router.get("/reviews", (request: Request, response: Response): void => {
    void platformTransaction(pool, request, response, async client => {
      const result = await client.query(
        `SELECT review.review_id::text AS review_id, review.tenant_id,
                review.order_id::text AS order_id, review.product_quality,
                review.listing_accuracy, review.delivery_punctuality,
                review.seller_communication, review.comment, review.submitted_at
           FROM public.rinovyx_store_reviews review
          WHERE review.moderation_state = 'pending'
          ORDER BY review.submitted_at ASC, review.review_id ASC
          LIMIT 100`
      );
      return result.rows;
    }).then(reviews => { if (reviews !== null) response.status(200).json({ reviews }); });
  });

  router.post("/reviews/:reviewId/moderate", (request: Request, response: Response): void => {
    const reviewId = request.params.reviewId;
    const body = request.body as Record<string, unknown> | null;
    if (typeof reviewId !== "string" || !UUID.test(reviewId) || !body ||
        typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 2 ||
        typeof body.action !== "string" || !ACTIONS.has(body.action) ||
        typeof body.reasonCode !== "string" || !REASONS.has(body.reasonCode)) {
      response.status(400).json({ error: "invalid_review_moderation_request" }); return;
    }
    void platformTransaction(pool, request, response, async (client, actorUserId) => {
      const result = await client.query<{ moderated: boolean }>(
        "SELECT public.rinovyx_moderate_store_review($1::uuid,$2::uuid,$3::text,$4::text) AS moderated",
        [actorUserId, reviewId, body.action, body.reasonCode]
      );
      return result.rows[0]?.moderated === true;
    }).then(moderated => {
      if (moderated === null) return;
      if (!moderated) response.status(409).json({ error: "review_moderation_transition_not_allowed" });
      else response.status(200).json({ status: "moderation_recorded" });
    });
  });

  return router;
}
