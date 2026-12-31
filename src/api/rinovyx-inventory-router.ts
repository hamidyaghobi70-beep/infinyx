import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { MerchantSuspendedError, TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import type { RinovyxSellerStoreCapabilityPort } from "../core/rinovyx-seller-store-capability.js";
import { RinovyxSellerStoreCapabilityUnavailableError } from "../core/rinovyx-seller-store-capability.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
type Availability = "active" | "out_of_stock" | "inactive";

function tenantSelector(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}
function fail(response: Response, error: unknown): void {
  if (error instanceof MerchantSuspendedError) response.status(423).json({ error: "merchant_suspended" });
  else if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError || error instanceof RinovyxSellerStoreCapabilityUnavailableError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/** Tenant-isolated seller inventory API. Quantity NULL means untracked stock. */
export function createRinovyxInventoryRouter(
  pool: Pool,
  sellerStoreCapability?: RinovyxSellerStoreCapabilityPort
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/store/products/:productId/inventory", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const productId = request.params.productId;
    if (typeof productId !== "string" || !UUID.test(productId)) {
      response.status(400).json({ error: "invalid_product_id" }); return;
    }
    if (!sellerStoreCapability) {
      response.status(503).json({ error: "tenant_service_unavailable" }); return;
    }
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "product.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => sellerStoreCapability.readInventory(tx, principal, productId)
    }).then(row => {
      if (!row) { response.status(404).json({ error: "product_not_found" }); return; }
      response.status(200).json({
        inventory: {
          stockQuantity: row.stock_quantity,
          availabilityStatus: row.archived_at ? "inactive" : row.availability_status,
          stockTrackingEnabled: row.stock_quantity !== null
        }
      });
    }).catch(error => fail(response, error));
  });

  router.patch("/store/products/:productId/inventory", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantSelector(request, response);
    if (!tenantId) return;
    const productId = request.params.productId;
    if (typeof productId !== "string" || !UUID.test(productId)) {
      response.status(400).json({ error: "invalid_product_id" }); return;
    }
    const body: unknown = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "invalid_inventory_fields" }); return;
    }
    const value = body as Record<string, unknown>;
    const allowed = new Set(["stockQuantity", "availabilityStatus"]);
    if (Object.keys(value).length === 0 || Object.keys(value).some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_inventory_fields" }); return;
    }
    if (value.stockQuantity !== undefined && value.stockQuantity !== null &&
        (!Number.isSafeInteger(value.stockQuantity) || (value.stockQuantity as number) < 0 ||
         (value.stockQuantity as number) > 2147483647)) {
      response.status(400).json({ error: "invalid_stock_quantity" }); return;
    }
    const requestedStatus = value.availabilityStatus;
    if (requestedStatus !== undefined &&
        requestedStatus !== "active" && requestedStatus !== "out_of_stock" && requestedStatus !== "inactive") {
      response.status(400).json({ error: "invalid_availability_status" }); return;
    }
    if (requestedStatus === "out_of_stock" && value.stockQuantity !== 0) {
      response.status(400).json({ error: "out_of_stock_requires_zero_quantity" }); return;
    }

    if (!sellerStoreCapability) {
      response.status(503).json({ error: "tenant_service_unavailable" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "product.update", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const result = await sellerStoreCapability.updateInventory(tx, principal, productId, {
          ...(Object.hasOwn(value, "stockQuantity") ? { stockQuantity: value.stockQuantity as number | null } : {}),
          ...(requestedStatus !== undefined ? { availabilityStatus: requestedStatus } : {})
        });
        if (result !== "not_found" && result !== "archived" && result !== "active_reservations") {
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action", outcome: "succeeded", correlationId,
            actorUserId: principal.userId, tenantId,
            resourceType: "product.inventory", resourceId: productId
          }, tx);
        }
        return result;
      }
    }).then(result => {
      if (result === "not_found") response.status(404).json({ error: "product_not_found" });
      else if (result === "archived") response.status(409).json({ error: "archived_product_cannot_be_activated" });
      else if (result === "active_reservations") response.status(409).json({ error: "stock_tracking_cannot_be_disabled_with_active_reservations" });
      else response.status(200).json({ inventory: {
        stockQuantity: result.inventory.stock_quantity,
        availabilityStatus: result.inventory.availability_status,
        stockTrackingEnabled: result.inventory.stock_quantity !== null
      } });
    }).catch(error => fail(response, error));
  });

  return router;
}
