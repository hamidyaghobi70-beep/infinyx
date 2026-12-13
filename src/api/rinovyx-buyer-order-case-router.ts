import { createHash } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";

const TOKEN = /^[a-f0-9]{64}$/u;
const CASE_TYPES = new Set(["cancellation", "return", "complaint"]);
const REASONS = new Set([
  "changed_mind", "duplicate_order", "wrong_item", "damaged_item",
  "not_as_described", "delivery_issue", "product_quality", "seller_promise", "other"
]);

/** Buyer-only, bearer-token scoped case intake. No free text or direct contact exchange. */
export function createRinovyxBuyerOrderCaseRouter(pool: Pool): Router {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: "buyer_order_case_rate_limited" })
  });

  router.post("/api/public/storefront/orders/cases", limiter, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const token = /^Bearer ([a-f0-9]{64})$/u.exec(request.get("authorization") ?? "")?.[1];
    const body: unknown = request.body;
    if (!token || !body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 2 ||
        typeof (body as Record<string, unknown>).caseType !== "string" ||
        typeof (body as Record<string, unknown>).reasonCode !== "string" ||
        !CASE_TYPES.has((body as Record<string, unknown>).caseType as string) ||
        !REASONS.has((body as Record<string, unknown>).reasonCode as string)) {
      response.status(400).json({ error: "invalid_buyer_order_case" });
      return;
    }
    const tokenHash = createHash("sha256").update(token, "utf8").digest();
    void pool.query<{ buyer_case: Record<string, unknown> | null }>(
      "SELECT public.rinovyx_submit_buyer_order_case($1::bytea, $2, $3) AS buyer_case",
      [tokenHash, (body as Record<string, string>).caseType, (body as Record<string, string>).reasonCode]
    ).then(result => {
      const created = result.rows[0]?.buyer_case ?? null;
      if (!created) { response.status(404).json({ error: "buyer_order_not_found" }); return; }
      if (created.error === "cancellation_not_available" || created.error === "return_not_available" ||
          created.error === "complaint_not_available") {
        response.status(409).json({ error: created.error });
        return;
      }
      if (typeof created.caseId !== "string" || created.state !== "open") {
        response.status(404).json({ error: "buyer_order_not_found" });
        return;
      }
      response.status(201).json({ case: created });
    }).catch(() => response.status(503).json({ error: "buyer_order_case_unavailable" }));
  });

  router.get("/api/public/storefront/orders/cases", limiter, (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const token = /^Bearer ([a-f0-9]{64})$/u.exec(request.get("authorization") ?? "")?.[1];
    if (!token) { response.status(400).json({ error: "invalid_buyer_order_case_token" }); return; }
    const tokenHash = createHash("sha256").update(token, "utf8").digest();
    void pool.query<{ buyer_cases: Record<string, unknown> | null }>(
      "SELECT public.rinovyx_get_buyer_order_cases($1::bytea) AS buyer_cases",
      [tokenHash]
    ).then(result => {
      const cases = result.rows[0]?.buyer_cases ?? null;
      if (!cases || !Array.isArray(cases.cases)) {
        response.status(404).json({ error: "buyer_order_not_found" });
        return;
      }
      response.status(200).json(cases);
    }).catch(() => response.status(503).json({ error: "buyer_order_cases_unavailable" }));
  });
  return router;
}
