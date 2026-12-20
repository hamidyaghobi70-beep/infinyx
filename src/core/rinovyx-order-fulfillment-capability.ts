import { randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import type { RinovyxOrderStateTransitionCapabilityPort } from "./rinovyx-order-state-transition-capability.js";
import {
  getTenantTransactionContext,
  TenantPersistenceError,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export type RinovyxFulfillmentStatus = "not_started" | "preparing" | "dispatched" | "completed";
export type RinovyxFulfillmentAdvanceResult =
  | { readonly status: "not_found" }
  | { readonly status: "order_not_confirmed" }
  | { readonly status: "terminal" }
  | { readonly status: "delivery_confirmation_required" }
  | { readonly status: "advanced"; readonly fulfillmentStatus: Exclude<RinovyxFulfillmentStatus, "not_started"> };

export interface RinovyxOrderFulfillmentCapabilityPort {
  advanceFulfillment(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string,
    note: string | null
  ): Promise<RinovyxFulfillmentAdvanceResult>;
}

export class RinovyxOrderFulfillmentCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX order-fulfillment capability is not running.");
    this.name = "RinovyxOrderFulfillmentCapabilityUnavailableError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const NEXT: Readonly<Record<RinovyxFulfillmentStatus, Exclude<RinovyxFulfillmentStatus, "not_started"> | null>> = {
  not_started: "preparing",
  preparing: "dispatched",
  dispatched: "completed",
  completed: null
};

export function createRinovyxOrderFulfillmentCapability(stateTransitionCapability: RinovyxOrderStateTransitionCapabilityPort): {
  readonly module: CoreModule;
  readonly port: RinovyxOrderFulfillmentCapabilityPort;
} {
  let active = false;
  const port: RinovyxOrderFulfillmentCapabilityPort = Object.freeze({
    async advanceFulfillment(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string,
      note: string | null
    ): Promise<RinovyxFulfillmentAdvanceResult> {
      if (!active) throw new RinovyxOrderFulfillmentCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }
      if (note !== null && (typeof note !== "string" || note !== note.trim() ||
          note.length > 500 || CONTROL.test(note))) {
        throw new TypeError("Fulfillment note is invalid.");
      }

      const rows = await transaction.query<{
        status: string;
        fulfillment_status: RinovyxFulfillmentStatus;
      }>(
        `SELECT status, fulfillment_status
           FROM orders
          WHERE tenant_id = $1 AND order_id = $2::uuid
          FOR UPDATE`,
        [context.tenantId, orderId]
      );
      const order = rows[0];
      if (!order) return { status: "not_found" };
      if (order.status !== "confirmed" && order.status !== "fulfilled") {
        return { status: "order_not_confirmed" };
      }
      // A seller dispatch is not proof of delivery. Until the persisted buyer
      // confirmation/objection window is wired, never auto-complete here.
      if (order.fulfillment_status === "dispatched") {
        return { status: "delivery_confirmation_required" };
      }
      const next = NEXT[order.fulfillment_status];
      if (!next) return { status: "terminal" };

      if (next === "completed") {
        // The canonical state-transition capability atomically completes both
        // order.status and fulfillment_status under Migration 062's constraint.
        const transition = await stateTransitionCapability.transitionOrder(
          transaction, principal, orderId, "fulfill", note
        );
        if (transition !== "updated") throw new TenantPersistenceError();
      } else {
        await transaction.query(
          "UPDATE orders SET fulfillment_status = $1::varchar, updated_at = now() WHERE tenant_id = $2 AND order_id = $3::uuid",
          [next, context.tenantId, orderId]
        );
        await transaction.query(
          `INSERT INTO rinovyx_order_fulfillment_events
             (event_id, tenant_id, order_id, actor_user_id, previous_status, new_status, note)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7)`,
          [randomUUID(), context.tenantId, orderId, principal.userId, order.fulfillment_status, next, note]
        );
      }
      return { status: "advanced", fulfillmentStatus: next };
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-order-fulfillment-operations",
    version: "1.0.0",
    dependencies: ["rinovyx-order-fulfillment", "rinovyx-order-state-transitions"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
