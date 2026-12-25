import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { authorizePlatformPermission } from "../security/platform-authorization.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

/** Permission-gated, audited review moderation. It never mutates orders or financial records. */
export function createPlatformReviewModerationRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const router = Router();
  router.use((_req: Request, res: Response, next): void => {
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    next();
  });
  router.get("/customer-reviews", (req: Request, res: Response): void => {
    const principal = getAuthenticatedPrincipal(req);
    if (!principal) { res.status(401).json({ error: "unauthorized" }); return; }
    const rawLimit = req.query.limit;
    let limit = 50;
    if (rawLimit !== undefined) {
      if (typeof rawLimit !== "string" || !/^(?:[1-9]|[1-9][0-9]|100)$/u.test(rawLimit)) {
        res.status(400).json({ error: "invalid_review_queue_limit" }); return;
      }
      limit = Number(rawLimit);
    }
    const correlationId = randomUUID();
    void (async () => {
      const client = await pool.connect();
      let open = false;
      try {
        await client.query("BEGIN"); open = true;
        await client.query("SELECT set_config('app.tenant_id','',true)");
        await client.query("SELECT set_config('app.user_id',$1,true)", [principal.userId]);
        const permission = await authorizePlatformPermission(client, principal, "platform.customer.review.moderate");
        if (!permission.allowed) {
          const reason = permission.reason === "staff_inactive" ? "account_inactive"
            : permission.reason === "permission_missing" ? "permission_missing" : "policy_rejected";
          await client.query(
            "SELECT public.platform_record_review_authorization_denial($1::uuid,$2::text,$3::uuid)",
            [principal.userId, reason, correlationId]
          );
          await client.query("COMMIT"); open = false;
          res.status(404).json({ error: "platform_resource_not_found" });
          return;
        }
        const result = await client.query(
          "SELECT public.platform_list_order_reviews($1::uuid,$2::integer,$3::uuid) AS result",
          [principal.userId, limit, correlationId]
        );
        await client.query("COMMIT"); open = false;
        res.status(200).json(result.rows[0]?.result ?? { reviews: [] });
      } catch {
        if (open) { try { await client.query("ROLLBACK"); open = false; } catch { /* discard uncertain transaction */ } }
        if (!res.headersSent) res.status(503).json({ error: "platform_review_queue_unavailable" });
      } finally {
        client.release(open ? new Error("Uncertain review queue transaction") : undefined);
      }
    })();
  });

  router.post("/customer-reviews/:reviewId/moderate", (req: Request, res: Response): void => {
    const principal = getAuthenticatedPrincipal(req);
    if (!principal) { res.status(401).json({ error: "unauthorized" }); return; }
    const rawReviewId = req.params.reviewId;
    const body: unknown = req.body;
    const record = body && typeof body === "object" && !Array.isArray(body)
      ? body as Record<string, unknown> : null;
    const action = record?.action;
    const reason = record?.reason;
    if (typeof rawReviewId !== "string" || !UUID.test(rawReviewId) ||
        !record || Object.keys(record).length !== 2 ||
        typeof action !== "string" || (action !== "hide" && action !== "restore") ||
        typeof reason !== "string" || reason.trim().length < 8 ||
        reason.length > 500 || CONTROL.test(reason)) {
      res.status(400).json({ error: "invalid_review_moderation_request" }); return;
    }
    const reviewId = rawReviewId;
    const correlationId = randomUUID();
    void (async () => {
      const client = await pool.connect();
      let open = false;
      try {
        await client.query("BEGIN"); open = true;
        await client.query("SELECT set_config('app.tenant_id','',true)");
        await client.query("SELECT set_config('app.user_id',$1,true)", [principal.userId]);
        const permission = await authorizePlatformPermission(client, principal, "platform.customer.review.moderate");
        if (!permission.allowed) {
          const denialReason = permission.reason === "staff_inactive" ? "account_inactive"
            : permission.reason === "permission_missing" ? "permission_missing" : "policy_rejected";
          await client.query(
            "SELECT public.platform_record_review_authorization_denial($1::uuid,$2::text,$3::uuid)",
            [principal.userId, denialReason, correlationId]
          );
          await client.query("COMMIT"); open = false;
          res.status(404).json({ error: "platform_resource_not_found" });
          return;
        }
        const result = await client.query(
          "SELECT public.platform_moderate_order_review($1::uuid,$2::uuid,$3::text,$4::text,$5::uuid) AS result",
          [principal.userId, reviewId, action,
            reason, correlationId]
        );
        await client.query("COMMIT"); open = false;
        res.status(result.rows[0]?.result?.status === "not_found" ? 404 : 200)
          .json({ moderation: result.rows[0]?.result ?? { status: "unavailable" } });
      } catch {
        if (open) { try { await client.query("ROLLBACK"); open = false; } catch { /* discard uncertain transaction */ } }
        if (!res.headersSent) res.status(503).json({ error: "platform_review_moderation_unavailable" });
      } finally {
        client.release(open ? new Error("Uncertain review moderation transaction") : undefined);
      }
    })();
  });
  return router;
}
