import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;

function tenantSelector(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}
function fail(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found_or_forbidden" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/** Seller can read only its own reviews and add one separate public response. */
export function createRinovyxSellerStoreReviewRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/reviews", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => tx.query(
        `SELECT review.review_id::text AS review_id, review.product_quality,
                review.listing_accuracy, review.delivery_punctuality,
                review.seller_communication, review.comment, review.moderation_state,
                review.submitted_at, review.published_at,
                response.response_text, response.created_at AS response_at
           FROM rinovyx_store_reviews review
           LEFT JOIN rinovyx_store_review_responses response
             ON response.tenant_id = review.tenant_id AND response.review_id = review.review_id
          WHERE review.tenant_id = $1
          ORDER BY review.submitted_at DESC, review.review_id DESC
          LIMIT 100`, [tenantId]
      )
    }).then(reviews => response.status(200).json({ reviews }))
      .catch(error => fail(response, error));
  });

  router.post("/reviews/:reviewId/response", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const reviewId = request.params.reviewId;
    const body = request.body as Record<string, unknown> | null;
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (typeof reviewId !== "string" || !UUID.test(reviewId) || !body ||
        typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 ||
        text.length < 1 || text.length > 1200 || CONTROL.test(text) ||
        /(https?:\/\/|www\.|(?:[a-z0-9_-]+\.)+(?:com|ir|net|org|co|me|io|app|shop)\b|(?:\+?\d[\d\s().-]{7,}\d))/iu.test(text)) {
      response.status(400).json({ error: "invalid_seller_review_response" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "tenant.settings.manage", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const eligible = await tx.query<{ review_id: string }>(
          `SELECT review_id::text AS review_id
             FROM rinovyx_store_reviews
            WHERE tenant_id = $1 AND review_id = $2::uuid
              AND moderation_state = 'published'`,
          [tenantId, reviewId]
        );
        if (eligible.length !== 1) return "not_found" as const;
        const inserted = await tx.query(
          `INSERT INTO rinovyx_store_review_responses
             (response_id, tenant_id, review_id, response_text, actor_user_id)
           VALUES ($1::uuid, $2, $3::uuid, $4, $5::uuid)
           ON CONFLICT (tenant_id, review_id) DO NOTHING
           RETURNING response_id::text AS response_id, created_at`,
          [randomUUID(), tenantId, reviewId, text, principal.userId]
        );
        if (inserted.length !== 1) return "already_responded" as const;
        await tx.query(
          `INSERT INTO rinovyx_store_review_events
             (event_id, tenant_id, review_id, event_code, actor_kind, actor_user_id)
           VALUES ($1::uuid, $2, $3::uuid, 'seller_responded', 'seller', $4::uuid)`,
          [randomUUID(), tenantId, reviewId, principal.userId]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.store_review_response", resourceId: reviewId
        }, tx);
        return "created" as const;
      }
    }).then(result => {
      if (result === "not_found") response.status(404).json({ error: "published_review_not_found" });
      else if (result === "already_responded") response.status(409).json({ error: "seller_response_already_exists" });
      else response.status(201).json({ status: "response_published" });
    }).catch(error => fail(response, error));
  });

  return router;
}
