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

export type RinovyxOrderConfirmationPreflightResult =
  | "ready" | "not_found" | "not_draft" | "empty" | "financial_scope_ack_required";

export interface RinovyxOrderStateTransitionCapabilityPort {
  validateOrderConfirmation(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string,
    subtotalOnlyAcknowledged: boolean
  ): Promise<RinovyxOrderConfirmationPreflightResult>;
  createFinancialSnapshot(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string,
    snapshotId: string
  ): Promise<"created" | "not_found" | "not_draft" | "empty">;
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
 * Owns the canonical order status state machine and immutable financial snapshot
 * preparation. The authenticated API remains responsible for authorization,
 * transaction creation, inventory orchestration, and security audit.
 */
export function createRinovyxOrderStateTransitionCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxOrderStateTransitionCapabilityPort;
} {
  let active = false;
  const port: RinovyxOrderStateTransitionCapabilityPort = Object.freeze({
    async validateOrderConfirmation(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string,
      subtotalOnlyAcknowledged: boolean
    ): Promise<RinovyxOrderConfirmationPreflightResult> {
      if (!active) throw new RinovyxOrderStateTransitionCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }
      if (typeof subtotalOnlyAcknowledged !== "boolean") {
        throw new TypeError("Subtotal-only acknowledgement must be boolean.");
      }
      const orders = await transaction.query<{ status: string; order_origin: string | null }>(
        `SELECT status, order_origin FROM orders
          WHERE tenant_id = $1 AND order_id = $2::uuid
          FOR UPDATE`,
        [context.tenantId, orderId]
      );
      const order = orders[0];
      if (!order) return "not_found";
      if (order.status !== "draft") return "not_draft";
      if (order.order_origin === "storefront" && !subtotalOnlyAcknowledged) {
        return "financial_scope_ack_required";
      }
      const items = await transaction.query<{ present: boolean }>(
        `SELECT true AS present FROM order_items
          WHERE tenant_id = $1 AND order_id = $2::uuid
          LIMIT 1`,
        [context.tenantId, orderId]
      );
      return items.length > 0 ? "ready" : "empty";
    },
    async createFinancialSnapshot(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string,
      snapshotId: string
    ): Promise<"created" | "not_found" | "not_draft" | "empty"> {
      if (!active) throw new RinovyxOrderStateTransitionCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId) ||
          typeof snapshotId !== "string" || !UUID.test(snapshotId)) {
        throw new TypeError("Order and financial snapshot identifiers must be UUIDs.");
      }

      const rows = await transaction.query<{
        status: "draft" | "confirmed" | "fulfilled" | "cancelled";
        order_origin: string | null;
        subtotal_minor_units: string;
        total_minor_units: string;
        currency_code: string;
        currency_minor_unit_exponent: number;
      }>(
        `SELECT status, order_origin, subtotal_minor_units::text,
                total_minor_units::text, currency_code, currency_minor_unit_exponent
           FROM orders
          WHERE tenant_id = $1 AND order_id = $2::uuid
          FOR UPDATE`,
        [context.tenantId, orderId]
      );
      const order = rows[0];
      if (!order) return "not_found";
      if (order.status !== "draft") return "not_draft";
      if (!/^[A-Z]{3}$/u.test(order.currency_code) ||
          !Number.isInteger(order.currency_minor_unit_exponent) ||
          order.currency_minor_unit_exponent < 0 || order.currency_minor_unit_exponent > 3 ||
          !/^(0|[1-9][0-9]{0,18})$/u.test(order.subtotal_minor_units) ||
          !/^(0|[1-9][0-9]{0,18})$/u.test(order.total_minor_units)) {
        throw new TypeError("Order financial snapshot source is invalid.");
      }

      const items = await transaction.query<{
        order_item_id: string;
        line_total_minor_units: string;
      }>(
        `SELECT order_item_id::text AS order_item_id,
                line_total_minor_units::text AS line_total_minor_units
           FROM order_items
          WHERE tenant_id = $1 AND order_id = $2::uuid
          ORDER BY order_item_id ASC`,
        [context.tenantId, orderId]
      );
      if (items.length < 1) return "empty";

      if (order.order_origin === "storefront") {
        // OFG-02 evidence is append-only and must precede its immutable snapshot
        // header. The foreign key is deferred until the tenant transaction commits.
        for (const item of items) {
          if (!UUID.test(item.order_item_id) ||
              !/^(0|[1-9][0-9]{0,18})$/u.test(item.line_total_minor_units)) {
            throw new TypeError("Storefront order item financial evidence is invalid.");
          }
          await transaction.query(
            `INSERT INTO rinovyx_order_financial_item_allocations
               (allocation_id, tenant_id, order_id, snapshot_id, order_item_id,
                gross_minor_units, discount_minor_units, net_merchandise_minor_units,
                currency_code, currency_minor_unit_exponent, calculation_version)
             VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid,
                     $6::bigint, 0, $6::bigint, $7, $8, 'legacy-subtotal-only-v1')`,
            [randomUUID(), context.tenantId, orderId, snapshotId, item.order_item_id,
             item.line_total_minor_units, order.currency_code, order.currency_minor_unit_exponent]
          );
        }
      }

      await transaction.query(
        `INSERT INTO rinovyx_order_financial_snapshots
           (snapshot_id, tenant_id, order_id, currency_code,
            currency_minor_unit_exponent, merchandise_subtotal_minor_units,
            discount_minor_units, tax_minor_units, shipping_minor_units,
            other_charge_minor_units, payable_total_minor_units, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6::bigint,
                 0, 0, 0, 0, $7::bigint, 'legacy-subtotal-only-v1')`,
        [snapshotId, context.tenantId, orderId, order.currency_code,
         order.currency_minor_unit_exponent, order.subtotal_minor_units,
         order.total_minor_units]
      );
      return "created";
    },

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
