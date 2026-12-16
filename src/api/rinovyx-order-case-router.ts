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
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const RESPONSES = new Set(["received", "reviewing", "need_buyer_action", "cannot_process", "closed_no_order_change"]);
const EVENT_BY_RESPONSE: Record<string, string> = {
  received: "seller_received",
  reviewing: "seller_reviewing",
  need_buyer_action: "buyer_action_requested",
  cannot_process: "seller_cannot_process",
  closed_no_order_change: "case_closed_no_order_change"
};

function tenantIdFrom(request: Request, response: Response): string | null {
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

/** Seller-side structured case review. It never exposes buyer contact data or performs refunds/order cancellation. */
export function createRinovyxOrderCaseRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/store/orders/:orderId/customer-cases", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" }); return;
    }
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "order.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async tx => {
        const cases = await tx.query<{
          case_id: string; case_type: string; reason_code: string; state: string;
          seller_response_code: string | null; buyer_response_code: string | null; submitted_at: Date | string;
          updated_at: Date | string; closed_at: Date | string | null;
        }>(
          `SELECT case_id::text AS case_id, case_type, reason_code, state,
                  seller_response_code, buyer_response_code, submitted_at, updated_at, closed_at
             FROM rinovyx_public_order_cases
            WHERE tenant_id = $1 AND order_id = $2::uuid
            ORDER BY submitted_at DESC LIMIT 100`,
          [tenantId, orderId]
        );
        const ids = cases.map(row => row.case_id);
        const events = ids.length ? await tx.query<{
          case_id: string; actor_kind: string; event_code: string; occurred_at: Date | string;
        }>(
          `SELECT case_id::text AS case_id, actor_kind, event_code, occurred_at
             FROM rinovyx_public_order_case_events
            WHERE tenant_id = $1 AND case_id = ANY($2::uuid[])
            ORDER BY occurred_at, event_id`,
          [tenantId, ids]
        ) : [];
        return { cases, events };
      }
    }).then(result => {
      const history = new Map<string, typeof result.events>();
      for (const event of result.events) history.set(event.case_id, [...(history.get(event.case_id) ?? []), event]);
      response.status(200).json({
        cases: result.cases.map(item => ({
          caseId: item.case_id, caseType: item.case_type, reasonCode: item.reason_code,
          state: item.state, sellerResponseCode: item.seller_response_code,
          buyerResponseCode: item.buyer_response_code,
          submittedAt: new Date(item.submitted_at).toISOString(),
          updatedAt: new Date(item.updated_at).toISOString(),
          closedAt: item.closed_at ? new Date(item.closed_at).toISOString() : null,
          history: (history.get(item.case_id) ?? []).map(event => ({
            actor: event.actor_kind, event: event.event_code, occurredAt: new Date(event.occurred_at).toISOString()
          }))
        }))
      });
    }).catch(error => fail(response, error));
  });

  router.post("/store/orders/:orderId/customer-cases/:caseId/respond", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const orderId = request.params.orderId;
    const caseId = request.params.caseId;
    if (typeof orderId !== "string" || !UUID.test(orderId) ||
        typeof caseId !== "string" || !UUID.test(caseId)) {
      response.status(400).json({ error: "invalid_order_case_id" }); return;
    }
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 || typeof (body as Record<string, unknown>).responseCode !== "string" ||
        !RESPONSES.has((body as Record<string, unknown>).responseCode as string)) {
      response.status(400).json({ error: "invalid_order_case_response" }); return;
    }
    const responseCode = (body as { responseCode: string }).responseCode;
    const eventCode = EVENT_BY_RESPONSE[responseCode];
    if (!eventCode) { response.status(400).json({ error: "invalid_order_case_response" }); return; }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "order.update", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const locked = await tx.query<{ state: string }>(
          `SELECT state FROM rinovyx_public_order_cases
            WHERE tenant_id = $1 AND order_id = $2::uuid AND case_id = $3::uuid
            FOR UPDATE`,
          [tenantId, orderId, caseId]
        );
        if (!locked[0]) return "not_found" as const;
        if (locked[0].state === "closed") return "closed" as const;
        const nextState = responseCode === "closed_no_order_change" ? "closed" : "responded";
        await tx.query(
          `UPDATE rinovyx_public_order_cases
              SET state = $1, seller_response_code = $2,
                  seller_actor_user_id = $3::uuid, updated_at = clock_timestamp(),
                  closed_at = CASE WHEN $1 = 'closed' THEN clock_timestamp() ELSE NULL END
            WHERE tenant_id = $4 AND order_id = $5::uuid AND case_id = $6::uuid`,
          [nextState, responseCode, principal.userId, tenantId, orderId, caseId]
        );
        await tx.query(
          `INSERT INTO rinovyx_public_order_case_events
             (event_id, tenant_id, case_id, actor_kind, actor_user_id, event_code)
           VALUES ($1::uuid, $2, $3::uuid, 'seller', $4::uuid, $5)`,
          [randomUUID(), tenantId, caseId, principal.userId, eventCode]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.order_case", resourceId: caseId
        }, tx);
        return nextState;
      }
    }).then(result => {
      if (result === "not_found") response.status(404).json({ error: "order_case_not_found" });
      else if (result === "closed") response.status(409).json({ error: "order_case_closed" });
      else response.status(200).json({ state: result, responseCode });
    }).catch(error => fail(response, error));
  });
  return router;
}
