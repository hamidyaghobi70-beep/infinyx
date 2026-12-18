import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { MerchantSuspendedError, TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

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
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}

/** Tenant-isolated seller inventory API. Quantity NULL means untracked stock. */
export function createRinovyxInventoryRouter(pool: Pool): Router {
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
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "product.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async tx => {
        const rows = await tx.query<{
          stock_quantity: number | null; availability_status: Availability; archived_at: Date | string | null;
        }>(
          `SELECT stock_quantity, availability_status, archived_at
             FROM products WHERE tenant_id = $1 AND product_id = $2::uuid`,
          [tenantId, productId]
        );
        return rows[0] ?? null;
      }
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

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "product.update", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const current = await tx.query<{
          stock_quantity: number | null; availability_status: Availability; archived_at: Date | string | null;
        }>(
          `SELECT stock_quantity, availability_status, archived_at
             FROM products WHERE tenant_id = $1 AND product_id = $2::uuid FOR UPDATE`,
          [tenantId, productId]
        );
        const before = current[0];
        if (!before) return "not_found" as const;
        // A live order reservation must remain restorable if that order is cancelled.
        // Disabling stock tracking while reservations exist would make the release
        // path unable to restore the reserved quantity and permanently block cancellation.
        if (value.stockQuantity === null) {
          const reservations = await tx.query<{ has_active_reservations: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM rinovyx_order_stock_reservations
                WHERE tenant_id = $1 AND product_id = $2::uuid AND released_at IS NULL
             ) AS has_active_reservations`,
            [tenantId, productId]
          );
          if (reservations[0]?.has_active_reservations === true) return "active_reservations" as const;
        }
        const stock = value.stockQuantity === undefined ? before.stock_quantity : value.stockQuantity as number | null;
        let status: Availability = requestedStatus === undefined ? before.availability_status : requestedStatus;
        if (stock === 0 && status !== "inactive") status = "out_of_stock";
        else if (status === "out_of_stock" && stock !== 0) status = "active";
        if (before.archived_at !== null && status === "active") return "archived" as const;
        const updated = await tx.query<{
          stock_quantity: number | null; availability_status: Availability;
        }>(
          `UPDATE products
              SET stock_quantity = $1, availability_status = $2, updated_at = now()
            WHERE tenant_id = $3 AND product_id = $4::uuid
            RETURNING stock_quantity, availability_status`,
          [stock, status, tenantId, productId]
        );
        if (updated.length !== 1) return "not_found" as const;
        await tx.query(
          `INSERT INTO rinovyx_inventory_events
             (event_id, tenant_id, product_id, actor_user_id,
              previous_stock_quantity, new_stock_quantity,
              previous_availability_status, new_availability_status, reason)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9)`,
          [randomUUID(), tenantId, productId, principal.userId,
           before.stock_quantity, updated[0]!.stock_quantity,
           before.availability_status, updated[0]!.availability_status,
           value.stockQuantity !== undefined ? "stock_recount" : "availability_change"]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "product.inventory", resourceId: productId
        }, tx);
        return { kind: "updated" as const, inventory: updated[0]! };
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
