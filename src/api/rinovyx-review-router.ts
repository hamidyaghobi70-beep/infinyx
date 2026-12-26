import { createHash, randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { rateLimit, type Store } from "express-rate-limit";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TOKEN = /^Bearer ([a-f0-9]{64})$/u;
const IDEMPOTENCY = /^[A-Za-z0-9._:-]{16,128}$/u;
const SLUG = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/u;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const REPORT_REASONS = new Set(["personal_information", "harassment", "spam", "conflict_of_interest", "other"]);

function exactObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function fail(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found_or_forbidden" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

export interface RinovyxReviewRouterOptions {
  readonly rateLimitStoreFactory?: (namespace: string) => Store;
}

/** Public buyer review submission, public storefront review reads, and buyer reporting. */
export function createRinovyxPublicReviewRouter(pool: Pool, options: RinovyxReviewRouterOptions = {}): Router {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const router = Router();
  const shared = (namespace: string): { store?: Store } => {
    const store = options.rateLimitStoreFactory?.(namespace);
    return store ? { store } : {};
  };
  const submitLimit = rateLimit({ windowMs: 900000, limit: 5, standardHeaders: true, legacyHeaders: false,
    ...shared("review-submit"), handler: (_req, res) => res.status(429).json({ error: "review_submit_rate_limited" }) });
  const readLimit = rateLimit({ windowMs: 900000, limit: 60, standardHeaders: true, legacyHeaders: false,
    ...shared("review-read"), handler: (_req, res) => res.status(429).json({ error: "review_read_rate_limited" }) });
  const reportLimit = rateLimit({ windowMs: 900000, limit: 5, standardHeaders: true, legacyHeaders: false,
    ...shared("review-report"), handler: (_req, res) => res.status(429).json({ error: "review_report_rate_limited" }) });
  router.use((_req: Request, res: Response, next): void => {
    res.set("Cache-Control", "no-store"); res.set("Referrer-Policy", "no-referrer");
    res.set("X-Content-Type-Options", "nosniff"); next();
  });

  router.get("/api/public/storefront/reviews/:slug", readLimit, (req: Request, res: Response): void => {
    const slug = req.params.slug;
    if (typeof slug !== "string" || !SLUG.test(slug)) { res.status(400).json({ error: "invalid_storefront_slug" }); return; }
    void pool.query("SELECT public.rinovyx_list_public_store_reviews($1,20) AS result", [slug]).then(result => {
      const value = result.rows[0]?.result;
      if (!value) res.status(404).json({ error: "storefront_not_found" });
      else res.status(200).json(value);
    }).catch(() => res.status(503).json({ error: "public_reviews_unavailable" }));
  });

  router.post("/api/public/storefront/orders/reviews", submitLimit, (req: Request, res: Response): void => {
    const token = TOKEN.exec(req.get("authorization") ?? "")?.[1];
    const body: unknown = req.body;
    const keys = ["productQuality", "descriptionAccuracy", "sellerCommunication", "deliveryExperience", "reviewText", "idempotencyKey"];
    if (!token || !exactObject(body, keys) ||
        !Number.isInteger(body.productQuality) || (body.productQuality as number) < 1 || (body.productQuality as number) > 5 ||
        !Number.isInteger(body.descriptionAccuracy) || (body.descriptionAccuracy as number) < 1 || (body.descriptionAccuracy as number) > 5 ||
        !Number.isInteger(body.sellerCommunication) || (body.sellerCommunication as number) < 1 || (body.sellerCommunication as number) > 5 ||
        !Number.isInteger(body.deliveryExperience) || (body.deliveryExperience as number) < 1 || (body.deliveryExperience as number) > 5 ||
        !(body.reviewText === null || typeof body.reviewText === "string") ||
        (typeof body.reviewText === "string" && (body.reviewText.trim().length === 0 || body.reviewText.length > 2000 || CONTROL.test(body.reviewText))) ||
        typeof body.idempotencyKey !== "string" || !IDEMPOTENCY.test(body.idempotencyKey)) {
      res.status(400).json({ error: "invalid_order_review" }); return;
    }
    const hash = createHash("sha256").update(token, "utf8").digest();
    void pool.query("SELECT public.rinovyx_submit_order_review($1::bytea,$2::integer,$3::integer,$4::integer,$5::integer,$6::text,$7::text) AS result",
      [hash, body.productQuality, body.descriptionAccuracy, body.sellerCommunication, body.deliveryExperience, body.reviewText, body.idempotencyKey]
    ).then(result => {
      const outcome = result.rows[0]?.result;
      if (outcome?.status === "submitted") res.status(outcome.replayed ? 200 : 201).json({ review: outcome });
      else if (outcome?.status === "already_reviewed") res.status(409).json({ error: "order_already_reviewed" });
      else res.status(409).json({ error: "order_review_not_eligible" });
    }).catch(() => res.status(503).json({ error: "order_review_unavailable" }));
  });

  router.post("/api/public/storefront/orders/reviews/:reviewId/report", reportLimit, (req: Request, res: Response): void => {
    const token = TOKEN.exec(req.get("authorization") ?? "")?.[1];
    const reviewId = req.params.reviewId;
    const body: unknown = req.body;
    if (!token || typeof reviewId !== "string" || !UUID.test(reviewId) ||
        !exactObject(body, ["reasonCode", "idempotencyKey"]) ||
        typeof body.reasonCode !== "string" || !REPORT_REASONS.has(body.reasonCode) ||
        typeof body.idempotencyKey !== "string" || !IDEMPOTENCY.test(body.idempotencyKey)) {
      res.status(400).json({ error: "invalid_review_report" }); return;
    }
    const hash = createHash("sha256").update(token, "utf8").digest();
    void pool.query("SELECT public.rinovyx_report_public_order_review($1::bytea,$2::uuid,$3::text,$4::text) AS result",
      [hash, reviewId, body.reasonCode, body.idempotencyKey]
    ).then(result => {
      const report = result.rows[0]?.result;
      if (report?.status === "reported") res.status(report.replayed === true ? 200 : 201).json({ report });
      else res.status(404).json({ error: "review_not_found" });
    }).catch(() => res.status(503).json({ error: "review_report_unavailable" }));
  });
  return router;
}

/** Tenant-scoped seller review inbox and one-time response. */
export function createRinovyxSellerReviewRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const audit = new PostgresSecurityAuditSink(pool);
  router.use((_request: Request, response: Response, next): void => {
    response.set("Cache-Control", "no-store");
    response.set("X-Content-Type-Options", "nosniff");
    next();
  });

  router.get("/store/reviews", (req: Request, res: Response): void => {
    const principal = getAuthenticatedPrincipal(req);
    if (!principal) { res.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = req.query.tenantId;
    if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 256 || CONTROL.test(tenantId)) {
      res.status(400).json({ error: "invalid_tenant_selector" }); return;
    }
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId, permission: "order.read",
      audit: { sink: audit, correlationId: randomUUID() },
      execute: async tx => {
        const rows = await tx.query<{ result: { reviews?: unknown[] } | null }>("SELECT public.rinovyx_list_seller_order_reviews($1::text,100) AS result", [tenantId]);
        return rows[0]?.result?.reviews ?? [];
      }
    }).then(reviews => res.status(200).json({ reviews })).catch(error => fail(res, error));
  });

  router.post("/store/reviews/:reviewId/respond", (req: Request, res: Response): void => {
    const principal = getAuthenticatedPrincipal(req);
    if (!principal) { res.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = req.query.tenantId;
    const reviewId = req.params.reviewId;
    const body: unknown = req.body;
    if (typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 256 || CONTROL.test(tenantId) ||
        typeof reviewId !== "string" || !UUID.test(reviewId) ||
        !exactObject(body, ["responseText", "idempotencyKey"]) ||
        typeof body.responseText !== "string" || body.responseText.trim().length < 1 ||
        body.responseText.length > 1200 || CONTROL.test(body.responseText) ||
        typeof body.idempotencyKey !== "string" || !IDEMPOTENCY.test(body.idempotencyKey)) {
      res.status(400).json({ error: "invalid_review_response" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId, permission: "order.update",
      audit: { sink: audit, correlationId },
      execute: async tx => {
        const rows = await tx.query<{ result: { status?: string; responseId?: string } | null }>("SELECT public.rinovyx_respond_to_order_review($1::text,$2::uuid,$3::text,$4::text) AS result",
          [tenantId, reviewId, body.responseText, body.idempotencyKey]);
        const result = rows[0]?.result;
        const outcome = result?.status === "responded" || result?.status === "already_responded"
          ? "succeeded" : "failed";
        await recordSecurityAuditEvent(audit, {
          type: "privileged.action", outcome,
          ...(outcome === "failed" ? { reasonCode: "operation_failed" as const } : {}),
          correlationId, actorUserId: principal.userId,
          tenantId, resourceType: "rinovyx.order_review", resourceId: reviewId
        }, tx);
        return result;
      }
    }).then(result => {
      if (result?.status === "responded" || result?.status === "already_responded") res.status(200).json({ result });
      else if (result?.status === "response_already_used") res.status(409).json({ error: "review_response_already_used" });
      else res.status(404).json({ error: "review_not_found" });
    }).catch(error => fail(res, error));
  });
  return router;
}
