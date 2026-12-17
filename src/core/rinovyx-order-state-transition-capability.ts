import { randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export type RinovyxOrderStateTransition = "confirm" | "fulfill" | "cancel";
export type RinovyxOrderStateTransitionResult =
  | "updated"
  | "not_found"
  | "not_transitionable";

export interface RinovyxOrderStateTransitionCapabilityPort {
  transitionOrder(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string,
    transition: RinovyxOrderStateTransition,
    note?: string | null
  ): Promise<RinovyxOrderStateTransitionResult>;
}

export class RinovyxOrderStateTransitionCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX order-state transition capability is not running.");
    this.name = "RinovyxOrderStateTransitionCapabilityUnavailableError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

/**
 * Owns the canonical order status state machine. The authenticated API remains
 * responsible for authorization, transaction creation, financial snapshot
 * preparation, inventory orchestration, and security audit.
 */
export function createRinovyxOrderStateTransitionCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxOrderStateTransitionCapabilityPort;
} {
  let active = false;
  const port: RinovyxOrderStateTransitionCapabilityPort = Object.freeze({
    async transitionOrder(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string,
      transition: RinovyxOrderStateTransition,
      note: string | null = null
    ): Promise<RinovyxOrderStateTransitionResult> {
      if (!active) throw new RinovyxOrderStateTransitionCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }
      if (transition !== "confirm" && transition !== "fulfill" && transition !== "cancel") {
        throw new TypeError("Order state transition is invalid.");
      }
      if (note !== null && (typeof note !== "string" || note !== note.trim() ||
          note.length > 500 || CONTROL.test(note))) {
        throw new TypeError("Fulfillment note is invalid.");
      }

      const rows = await transaction.query<{
        status: "draft" | "confirmed" | "fulfilled" | "cancelled";
        fulfillment_status: "not_started" | "preparing" | "dispatched" | "completed";
      }>(
        `SELECT status, fulfillment_status
           FROM orders
          WHERE tenant_id = $1 AND order_id = $2::uuid
          FOR UPDATE`,
        [context.tenantId, orderId]
      );
      const order = rows[0];
      if (!order) return "not_found";

      if (transition === "confirm") {
        if (order.status !== "draft") return "not_transitionable";
        await transaction.query(
          "UPDATE orders SET status = 'confirmed', confirmed_at = now(), updated_at = now() WHERE tenant_id = $1 AND order_id = $2::uuid",
          [context.tenantId, orderId]
        );
        return "updated";
      }

      if (transition === "fulfill") {
        if (order.status === "fulfilled" && order.fulfillment_status === "completed") return "updated";
        if (order.status !== "confirmed" || order.fulfillment_status !== "dispatched") {
          return "not_transitionable";
        }
        // Migration 062 requires status and fulfillment_status to become terminal atomically.
        await transaction.query(
          "UPDATE orders SET status = 'fulfilled', fulfillment_status = 'completed', fulfilled_at = now(), updated_at = now() WHERE tenant_id = $1 AND order_id = $2::uuid",
          [context.tenantId, orderId]
        );
        await transaction.query(
          `INSERT INTO rinovyx_order_fulfillment_events
             (event_id, tenant_id, order_id, actor_user_id, previous_status, new_status, note)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'dispatched', 'completed', $5)`,
          [randomUUID(), context.tenantId, orderId, principal.userId, note]
        );
        return "updated";
      }

      if (order.status !== "draft" && order.status !== "confirmed") {
        return "not_transitionable";
      }
      // Once the parcel is dispatched, cancellation must not restore stock that
      // has already left the seller's inventory. Preparing orders remain cancellable.
      if (order.fulfillment_status === "dispatched" || order.fulfillment_status === "completed") {
        return "not_transitionable";
      }
      await transaction.query(
        "UPDATE orders SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE tenant_id = $1 AND order_id = $2::uuid",
        [context.tenantId, orderId]
      );
      return "updated";
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-order-state-transitions",
    version: "1.0.0",
    dependencies: ["rinovyx-order-inventory-reservations"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
