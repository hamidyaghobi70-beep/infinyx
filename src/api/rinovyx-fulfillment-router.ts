import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { MerchantSuspendedError, TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import type { RinovyxOrderReadCapabilityPort } from "../core/rinovyx-order-read-capability.js";
import type { RinovyxOrderFulfillmentCapabilityPort } from "../core/rinovyx-order-fulfillment-capability.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
type FulfillmentStatus = "not_started" | "preparing" | "dispatched" | "completed";
const NEXT: Record<FulfillmentStatus, FulfillmentStatus | null> = {
  not_started: "preparing", preparing: "dispatched", dispatched: "completed", completed: null
};

function tenantId(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" }); return null;
  }
  return value;
}
function fail(response: Response, error: unknown): void {
  if (error instanceof MerchantSuspendedError) response.status(423).json({ error: "merchant_suspended" });
  else if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/** Seller fulfilment state machine; buyer contact details are never selected or returned. */
export function createRinovyxFulfillmentRouter(
  pool: Pool,
  orderReadCapability?: RinovyxOrderReadCapabilityPort,
  orderFulfillmentCapability?: RinovyxOrderFulfillmentCapabilityPort
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/store/orders/:orderId/fulfillment", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const selectedTenant = tenantId(request, response);
    if (!selectedTenant) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" }); return;
    }
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId: selectedTenant, resourceTenantId: selectedTenant,
      permission: "order.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async tx => {
        if (orderReadCapability) {
          return orderReadCapability.readFulfillment(tx, principal, orderId);
        }
        const rows = await tx.query<{ status: string; fulfillment_status: FulfillmentStatus }>(
          "SELECT status, fulfillment_status FROM orders WHERE tenant_id = $1 AND order_id = $2::uuid",
          [selectedTenant, orderId]
        );
        if (!rows[0]) return null;
        const events = await tx.query<{ previous_status: string; new_status: string; note: string | null; occurred_at: Date | string }>(
          `SELECT previous_status, new_status, note, occurred_at
             FROM rinovyx_order_fulfillment_events
            WHERE tenant_id = $1 AND order_id = $2::uuid
            ORDER BY occurred_at, event_id`,
          [selectedTenant, orderId]
        );
        return { current: rows[0], events };
      }
    }).then(result => {
      if (!result) { response.status(404).json({ error: "order_not_found" }); return; }
      response.status(200).json({
        fulfillmentStatus: result.current.fulfillment_status,
        history: result.events.map(event => ({
          from: event.previous_status, to: event.new_status, note: event.note,
          occurredAt: event.occurred_at instanceof Date ? event.occurred_at.toISOString() : new Date(event.occurred_at).toISOString()
        }))
      });
    }).catch(error => fail(response, error));
  });

  router.post("/store/orders/:orderId/fulfillment/advance", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const selectedTenant = tenantId(request, response);
    if (!selectedTenant) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" }); return;
    }
    const body: unknown = request.body;
    if (body !== undefined && (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => key !== "note"))) {
      response.status(400).json({ error: "invalid_fulfillment_fields" }); return;
    }
    const rawNote = body && typeof body === "object" ? (body as Record<string, unknown>).note : undefined;
    if (rawNote !== undefined && rawNote !== null &&
        (typeof rawNote !== "string" || rawNote.trim().length > 500 || CONTROL.test(rawNote))) {
      response.status(400).json({ error: "invalid_fulfillment_note" }); return;
    }
    const note = typeof rawNote === "string" ? rawNote.trim() || null : null;
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId: selectedTenant, resourceTenantId: selectedTenant,
      permission: "order.update", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        if (orderFulfillmentCapability) {
          const result = await orderFulfillmentCapability.advanceFulfillment(tx, principal, orderId, note);
          if (result.status === "advanced") {
            await recordSecurityAuditEvent(auditSink, {
              type: "privileged.action", outcome: "succeeded", correlationId,
              actorUserId: principal.userId, tenantId: selectedTenant,
              resourceType: "order.fulfillment", resourceId: orderId
            }, tx);
          }
          return result;
        }
        const rows = await tx.query<{ status: string; fulfillment_status: FulfillmentStatus }>(
          `SELECT status, fulfillment_status FROM orders
            WHERE tenant_id = $1 AND order_id = $2::uuid FOR UPDATE`,
          [selectedTenant, orderId]
        );
        const order = rows[0];
        if (!order) return { status: "not_found" } as const;
        if (order.status !== "confirmed" && order.status !== "fulfilled") return { status: "order_not_confirmed" } as const;
        const next = NEXT[order.fulfillment_status];
        if (!next) return { status: "terminal" } as const;
        await tx.query(
          "UPDATE orders SET fulfillment_status = $1::varchar, status = CASE WHEN $1::varchar = 'completed' AND status = 'confirmed' THEN 'fulfilled' ELSE status END, fulfilled_at = CASE WHEN $1::varchar = 'completed' AND status = 'confirmed' THEN now() ELSE fulfilled_at END, updated_at = now() WHERE tenant_id = $2 AND order_id = $3::uuid",
          [next, selectedTenant, orderId]
        );
        await tx.query(
          `INSERT INTO rinovyx_order_fulfillment_events
             (event_id, tenant_id, order_id, actor_user_id, previous_status, new_status, note)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7)`,
          [randomUUID(), selectedTenant, orderId, principal.userId, order.fulfillment_status, next, note]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId: selectedTenant,
          resourceType: "order.fulfillment", resourceId: orderId
        }, tx);
        return { status: "advanced", fulfillmentStatus: next } as const;
      }
    }).then(result => {
      if (result.status === "not_found") response.status(404).json({ error: "order_not_found" });
      else if (result.status === "order_not_confirmed") response.status(409).json({ error: "order_not_confirmed" });
      else if (result.status === "terminal") response.status(409).json({ error: "fulfillment_already_completed" });
      else response.status(200).json({ fulfillmentStatus: result.fulfillmentStatus });
    }).catch(error => fail(response, error));
  });

  return router;
}
