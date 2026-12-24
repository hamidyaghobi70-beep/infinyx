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
  router.post("/customer-reviews/:reviewId/moderate", (req: Request, res: Response): void => {
    const principal = getAuthenticatedPrincipal(req);
    if (!principal) { res.status(401).json({ error: "unauthorized" }); return; }
    const reviewId = req.params.reviewId;
    const body: unknown = req.body;
    if (typeof reviewId !== "string" || !UUID.test(reviewId) ||
        !body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 2 ||
        typeof (body as Record<string, unknown>).action !== "string" ||
        !["hide", "restore"].includes((body as Record<string, string>).action) ||
        typeof (body as Record<string, unknown>).reason !== "string" ||
        ((body as Record<string, string>).reason.trim().length < 8) ||
        ((body as Record<string, string>).reason.length > 500) ||
        CONTROL.test((body as Record<string, string>).reason)) {
      res.status(400).json({ error: "invalid_review_moderation_request" }); return;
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
          await client.query("ROLLBACK"); open = false;
          res.status(404).json({ error: "platform_resource_not_found" });
          return;
        }
        const result = await client.query(
          "SELECT public.platform_moderate_order_review($1::uuid,$2::uuid,$3::text,$4::text,$5::uuid) AS result",
          [principal.userId, reviewId, (body as { action: string }).action,
            (body as { reason: string }).reason, correlationId]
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
