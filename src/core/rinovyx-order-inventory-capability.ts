import { randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export type RinovyxOrderInventoryReservationResult =
  | "reserved" | "not_found" | "not_draft" | "empty"
  | "inventory_unavailable" | "insufficient_stock";

export interface RinovyxOrderInventoryCapabilityPort {
  reserveOrderInventory(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string
  ): Promise<RinovyxOrderInventoryReservationResult>;
  releaseOrderInventory(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string
  ): Promise<"released" | "not_found" | "not_cancellable">;
}

export class RinovyxOrderInventoryCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX order-inventory capability is not running.");
    this.name = "RinovyxOrderInventoryCapabilityUnavailableError";
  }
}

type AvailabilityStatus = "active" | "out_of_stock" | "inactive";
interface OrderLine { readonly product_id: string; readonly quantity: number; }
interface ProductInventory {
  readonly product_id: string;
  readonly stock_quantity: number | null;
  readonly availability_status: AvailabilityStatus;
  readonly archived_at: Date | string | null;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_STOCK = 2147483647;

export function createRinovyxOrderInventoryCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxOrderInventoryCapabilityPort;
} {
  let active = false;
  const port: RinovyxOrderInventoryCapabilityPort = Object.freeze({
    async reserveOrderInventory(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string
    ): Promise<RinovyxOrderInventoryReservationResult> {
      if (!active) throw new RinovyxOrderInventoryCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }

      const orders = await transaction.query<{ status: string }>(
        `SELECT status FROM orders
          WHERE tenant_id = $1 AND order_id = $2::uuid
          FOR UPDATE`,
        [context.tenantId, orderId]
      );
      if (!orders[0]) return "not_found";
      if (orders[0].status !== "draft") return "not_draft";

      const lines = await transaction.query<OrderLine>(
        `SELECT product_id::text AS product_id, quantity
           FROM order_items
          WHERE tenant_id = $1 AND order_id = $2::uuid
          ORDER BY product_id ASC`,
        [context.tenantId, orderId]
      );
      if (lines.length === 0) return "empty";

      // Aggregate defensively so legacy duplicate lines cannot under-reserve stock.
      const quantities = new Map<string, number>();
      for (const line of lines) {
        if (!UUID.test(line.product_id) || !Number.isSafeInteger(line.quantity) ||
            line.quantity < 1 || line.quantity > MAX_STOCK) {
          throw new TypeError("Order inventory line is invalid.");
        }
        const total = (quantities.get(line.product_id) ?? 0) + line.quantity;
        if (!Number.isSafeInteger(total) || total > MAX_STOCK) {
          throw new RangeError("Order inventory quantity exceeds the supported limit.");
        }
        quantities.set(line.product_id, total);
      }

      const productIds = [...quantities.keys()].sort();
      const products = await transaction.query<ProductInventory>(
        `SELECT product_id::text AS product_id, stock_quantity,
                availability_status, archived_at
           FROM products
          WHERE tenant_id = $1 AND product_id = ANY($2::uuid[])
          ORDER BY product_id ASC
          FOR UPDATE`,
        [context.tenantId, productIds]
      );
      if (products.length !== productIds.length) return "inventory_unavailable";

      const byId = new Map(products.map(product => [product.product_id, product]));
      for (const productId of productIds) {
        const product = byId.get(productId);
        if (!product || product.archived_at !== null ||
            product.availability_status === "inactive") return "inventory_unavailable";
        const quantity = quantities.get(productId)!;
        if (product.stock_quantity !== null &&
            (!Number.isSafeInteger(product.stock_quantity) || product.stock_quantity < quantity)) {
          return "insufficient_stock";
        }
        if (product.availability_status !== "active") return "inventory_unavailable";
      }

      for (const productId of productIds) {
        const product = byId.get(productId)!;
        if (product.stock_quantity === null) continue;
        const quantity = quantities.get(productId)!;
        const nextQuantity = product.stock_quantity - quantity;
        const nextStatus: AvailabilityStatus = nextQuantity === 0 ? "out_of_stock" : "active";
        await transaction.query(
          `UPDATE products
              SET stock_quantity = $1, availability_status = $2, updated_at = now()
            WHERE tenant_id = $3 AND product_id = $4::uuid`,
          [nextQuantity, nextStatus, context.tenantId, productId]
        );
        await transaction.query(
          `INSERT INTO rinovyx_inventory_events
             (event_id, tenant_id, product_id, actor_user_id,
              previous_stock_quantity, new_stock_quantity,
              previous_availability_status, new_availability_status, reason)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, 'order_reservation')`,
          [randomUUID(), context.tenantId, productId, principal.userId,
           product.stock_quantity, nextQuantity, product.availability_status, nextStatus]
        );
        await transaction.query(
          `INSERT INTO rinovyx_order_stock_reservations
             (reservation_id, tenant_id, order_id, product_id, quantity)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5)`,
          [randomUUID(), context.tenantId, orderId, productId, quantity]
        );
      }
      return "reserved";
    },
    async releaseOrderInventory(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string
    ): Promise<"released" | "not_found" | "not_cancellable"> {
      if (!active) throw new RinovyxOrderInventoryCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }

      // Keep the same lock order as reservation: order first, then reservations,
      // then products in stable product_id order. All writes remain in the caller's
      // tenant transaction, so a failed release cannot partially restore stock.
      const orders = await transaction.query<{
        status: string;
        fulfillment_status: "not_started" | "preparing" | "dispatched" | "completed";
      }>(
        `SELECT status, fulfillment_status FROM orders
          WHERE tenant_id = $1 AND order_id = $2::uuid
          FOR UPDATE`,
        [context.tenantId, orderId]
      );
      const order = orders[0];
      if (!order) return "not_found";
      if (order.status !== "draft" && order.status !== "confirmed") return "not_cancellable";
      if (order.fulfillment_status === "dispatched" || order.fulfillment_status === "completed") {
        return "not_cancellable";
      }

      const reservations = await transaction.query<{ product_id: string; quantity: number }>(
        `SELECT product_id::text AS product_id, quantity
           FROM rinovyx_order_stock_reservations
          WHERE tenant_id = $1 AND order_id = $2::uuid AND released_at IS NULL
          ORDER BY product_id ASC
          FOR UPDATE`,
        [context.tenantId, orderId]
      );
      if (reservations.length === 0) return "released";

      const quantities = new Map<string, number>();
      for (const reservation of reservations) {
        if (!UUID.test(reservation.product_id) || !Number.isSafeInteger(reservation.quantity) ||
            reservation.quantity < 1 || reservation.quantity > MAX_STOCK) {
          throw new TypeError("Order inventory reservation is invalid.");
        }
        const total = (quantities.get(reservation.product_id) ?? 0) + reservation.quantity;
        if (!Number.isSafeInteger(total) || total > MAX_STOCK) {
          throw new RangeError("Order inventory release quantity exceeds the supported limit.");
        }
        quantities.set(reservation.product_id, total);
      }

      const productIds = [...quantities.keys()].sort();
      const products = await transaction.query<ProductInventory>(
        `SELECT product_id::text AS product_id, stock_quantity,
                availability_status, archived_at
           FROM products
          WHERE tenant_id = $1 AND product_id = ANY($2::uuid[])
          ORDER BY product_id ASC
          FOR UPDATE`,
        [context.tenantId, productIds]
      );
      if (products.length !== productIds.length) {
        throw new Error("A reserved inventory product is missing; release aborted.");
      }
      const byId = new Map(products.map(product => [product.product_id, product]));
      for (const productId of productIds) {
        const product = byId.get(productId)!;
        const quantity = quantities.get(productId)!;
        // Stock tracking may have been disabled by an older application version
        // while this reservation was active. In that legacy state there is no
        // quantity to restore; releasing the reservation must still allow cancellation.
        if (product.stock_quantity === null) continue;
        if (!Number.isSafeInteger(product.stock_quantity) ||
            product.stock_quantity < 0 || product.stock_quantity + quantity > MAX_STOCK) {
          throw new RangeError("Restored inventory quantity is outside the supported range.");
        }
      }

      for (const productId of productIds) {
        const product = byId.get(productId)!;
        // An untracked product has no numeric stock balance to restore.
        if (product.stock_quantity === null) continue;
        const restoredQuantity = product.stock_quantity + quantities.get(productId)!;
        const restoredStatus: AvailabilityStatus = product.archived_at !== null ||
          product.availability_status === "inactive"
          ? "inactive"
          : restoredQuantity > 0 ? "active" : "out_of_stock";
        await transaction.query(
          `UPDATE products
              SET stock_quantity = $1, availability_status = $2, updated_at = now()
            WHERE tenant_id = $3 AND product_id = $4::uuid`,
          [restoredQuantity, restoredStatus, context.tenantId, productId]
        );
        await transaction.query(
          `INSERT INTO rinovyx_inventory_events
             (event_id, tenant_id, product_id, actor_user_id,
              previous_stock_quantity, new_stock_quantity,
              previous_availability_status, new_availability_status, reason)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, 'order_release')`,
          [randomUUID(), context.tenantId, productId, principal.userId,
           product.stock_quantity, restoredQuantity, product.availability_status, restoredStatus]
        );
      }
      await transaction.query(
        `UPDATE rinovyx_order_stock_reservations
            SET released_at = now()
          WHERE tenant_id = $1 AND order_id = $2::uuid AND released_at IS NULL`,
        [context.tenantId, orderId]
      );
      return "released";
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-order-inventory-reservations",
    version: "1.0.0",
    dependencies: ["rinovyx-order-fulfillment"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
