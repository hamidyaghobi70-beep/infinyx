import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { MerchantSuspendedError, TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import { RinovyxOrderReadCapabilityUnavailableError, type RinovyxOrderReadCapabilityPort } from "../core/rinovyx-order-read-capability.js";
import { RinovyxOrderFulfillmentCapabilityUnavailableError, type RinovyxOrderFulfillmentCapabilityPort } from "../core/rinovyx-order-fulfillment-capability.js";
import { RinovyxOrderStateTransitionCapabilityUnavailableError } from "../core/rinovyx-order-state-transition-capability.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function tenantId(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" }); return null;
  }
  return value;
}
function fail(response: Response, error: unknown): void {
  if (error instanceof RinovyxOrderReadCapabilityUnavailableError) response.status(503).json({ error: "order_read_capability_unavailable" });
  else if (error instanceof RinovyxOrderFulfillmentCapabilityUnavailableError || error instanceof RinovyxOrderStateTransitionCapabilityUnavailableError) response.status(503).json({ error: "order_fulfillment_capability_unavailable" });
  else if (error instanceof MerchantSuspendedError) response.status(423).json({ error: "merchant_suspended" });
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
        if (!orderReadCapability) throw new RinovyxOrderReadCapabilityUnavailableError();
        return orderReadCapability.readFulfillment(tx, principal, orderId);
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
        if (!orderFulfillmentCapability) return { status: "core_unavailable" } as const;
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
    }).then(result => {
      if (result.status === "core_unavailable") response.status(503).json({ error: "order_fulfillment_core_unavailable" });
      else if (result.status === "not_found") response.status(404).json({ error: "order_not_found" });
      else if (result.status === "order_not_confirmed") response.status(409).json({ error: "order_not_confirmed" });
      else if (result.status === "terminal") response.status(409).json({ error: "fulfillment_already_completed" });
      else if (result.status === "delivery_confirmation_required") response.status(409).json({ error: "delivery_confirmation_required" });
      else response.status(200).json({ fulfillmentStatus: result.fulfillmentStatus });
    }).catch(error => fail(response, error));
  });

  router.post("/store/orders/:orderId/delivery-notice", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const selectedTenant = tenantId(request, response);
    if (!selectedTenant) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" }); return;
    }
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => key !== "idempotencyKey")) {
      response.status(400).json({ error: "invalid_delivery_notice_fields" }); return;
    }
    const idempotencyKey = (body as Record<string, unknown>).idempotencyKey;
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{16,96}$/u.test(idempotencyKey)) {
      response.status(400).json({ error: "invalid_delivery_notice_idempotency_key" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId: selectedTenant, resourceTenantId: selectedTenant,
      permission: "order.update", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        if (!orderFulfillmentCapability) return { status: "core_unavailable" } as const;
        const result = await orderFulfillmentCapability.recordDeliveryNotice(tx, principal, orderId, idempotencyKey);
        if (result.status === "awaiting_buyer") {
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action", outcome: "succeeded", correlationId,
            actorUserId: principal.userId, tenantId: selectedTenant,
            resourceType: "order.delivery_notice", resourceId: orderId
          }, tx);
        }
        return result;
      }
    }).then(result => {
      if (result.status === "core_unavailable") response.status(503).json({ error: "order_fulfillment_core_unavailable" });
      else if (result.status === "awaiting_buyer") response.status(200).json(result);
      else if (result.status === "not_found") response.status(404).json({ error: "order_not_found" });
      else if (result.status === "not_dispatched") response.status(409).json({ error: "order_not_dispatched" });
      else if (result.status === "seller_acceptance_required") response.status(409).json({ error: "seller_acceptance_required" });
      else if (result.status === "buyer_credential_unavailable") response.status(409).json({ error: "buyer_delivery_credential_unavailable" });
      else if (result.status === "unauthorized") response.status(403).json({ error: "delivery_notice_not_authorized" });
      else if (result.status === "notice_already_recorded") response.status(409).json({
        error: "delivery_notice_already_recorded",
        ...(typeof result.noticeAt === "string" ? { noticeAt: result.noticeAt } : {}),
        ...(typeof result.deadlineAt === "string" ? { deadlineAt: result.deadlineAt } : {})
      });
      else response.status(503).json({ error: "delivery_notice_unavailable" });
    }).catch(error => fail(response, error));
  });


  router.post("/store/orders/:orderId/delivery-deadline-extension", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const selectedTenant = tenantId(request, response);
    if (!selectedTenant) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" }); return;
    }
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => !["extensionHours", "reason", "idempotencyKey"].includes(key))) {
      response.status(400).json({ error: "invalid_deadline_extension_fields" }); return;
    }
    const value = body as Record<string, unknown>;
    if (!Number.isSafeInteger(value.extensionHours) || (value.extensionHours as number) < 1 ||
        (value.extensionHours as number) > 72 ||
        typeof value.reason !== "string" || value.reason !== value.reason.trim() ||
        value.reason.length < 12 || value.reason.length > 500 || CONTROL.test(value.reason) ||
        typeof value.idempotencyKey !== "string" ||
        !/^[A-Za-z0-9._:-]{16,96}$/u.test(value.idempotencyKey)) {
      response.status(400).json({ error: "invalid_deadline_extension_request" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId: selectedTenant, resourceTenantId: selectedTenant,
      permission: "order.update", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const rows = await tx.query<{ result: {
          status?: string; requestId?: string; baseDeadlineAt?: string;
          proposedDeadlineAt?: string; expiresAt?: string; replayed?: boolean;
        } }>(
          "SELECT public.rinovyx_request_seller_delivery_deadline_extension($1::uuid,$2::integer,$3::text,$4::text) AS result",
          [orderId, value.extensionHours, value.reason, value.idempotencyKey]
        );
        const outcome = rows[0]?.result;
        if (outcome?.status === "pending") {
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action", outcome: "succeeded", correlationId,
            actorUserId: principal.userId, tenantId: selectedTenant,
            resourceType: "order.delivery_deadline_extension",
            resourceId: outcome.requestId ?? orderId
          }, tx);
        }
        return outcome ?? { status: "unavailable" };
      }
    }).then(result => {
      if (result.status === "pending" || result.status === "accepted") response.status(result.replayed ? 200 : 201).json(result);
      else if (result.status === "unauthorized") response.status(403).json({ error: "deadline_extension_not_authorized" });
      else if (result.status === "not_found") response.status(404).json({ error: "order_not_found" });
      else if (["not_extendable", "deposit_not_verified", "deadline_elapsed",
                "pending_request_exists", "extension_cap_exceeded", "expired"].includes(String(result.status))) {
        response.status(409).json({ error: "deadline_extension_" + result.status });
      } else response.status(503).json({ error: "deadline_extension_unavailable" });
    }).catch(error => fail(response, error));
  });

  return router;
}
