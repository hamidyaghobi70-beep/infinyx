import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export type RinovyxOrderStatus = "draft" | "confirmed" | "fulfilled" | "cancelled";

export interface RinovyxOrderRecord {
  readonly order_id: string;
  readonly customer_id: string | null;
  readonly status: RinovyxOrderStatus;
  readonly fulfillment_status: "not_started" | "preparing" | "dispatched" | "completed";
  readonly order_origin?: string | null;
  readonly acquisition_class_snapshot?: "seller_owned_channel" | "rinovyx_agent" | "rinovyx_platform" | "unknown";
  readonly acquisition_channel_snapshot?: string | null;
  readonly acquisition_actor_snapshot?: string;
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
  readonly subtotal_minor_units: string;
  readonly payable_total_minor_units?: string | null;
  readonly notes: string | null;
  readonly confirmed_at: Date | string | null;
  readonly seller_delivery_due_at?: Date | string | null;
  readonly seller_delivery_deadline_extension_status?: "pending" | "accepted" | "expired" | null;
  readonly fulfilled_at: Date | string | null;
  readonly buyer_received_at?: Date | string | null;
  readonly payment_receipt_recorded?: boolean;
  readonly cancelled_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}

export interface RinovyxOrderItemRecord {
  readonly order_item_id: string;
  readonly product_id: string;
  readonly product_name_snapshot: string;
  readonly sku_snapshot: string | null;
  readonly quantity: number;
  readonly unit_price_minor_units: string;
  readonly line_total_minor_units: string;
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
}

export interface RinovyxOrderDetail {
  readonly order: RinovyxOrderRecord;
  readonly items: readonly RinovyxOrderItemRecord[];
}

export interface RinovyxBuyerShippingDetailsCiphertext {
  readonly name: string;
  readonly phone: string;
  readonly address: string;
  readonly postalCode: string | null;
}

export interface RinovyxOrderReadCapabilityPort {
  readBuyerShippingDetails(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string
  ): Promise<RinovyxBuyerShippingDetailsCiphertext | null>;
  readOrder(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string
  ): Promise<RinovyxOrderDetail | null>;
  readOrders(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    status: RinovyxOrderStatus | null
  ): Promise<readonly RinovyxOrderRecord[]>;
  readFulfillment(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string
  ): Promise<{
    readonly current: {
      readonly status: RinovyxOrderStatus;
      readonly fulfillment_status: "not_started" | "preparing" | "dispatched" | "completed";
    };
    readonly events: readonly {
      readonly previous_status: string;
      readonly new_status: string;
      readonly note: string | null;
      readonly occurred_at: Date | string;
    }[];
  } | null>;
}

export class RinovyxOrderReadCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX order-read capability is not running.");
    this.name = "RinovyxOrderReadCapabilityUnavailableError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ORDER_STATUSES = new Set<RinovyxOrderStatus>(["draft", "confirmed", "fulfilled", "cancelled"]);

export function createRinovyxOrderReadCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxOrderReadCapabilityPort;
} {
  let active = false;

  const port: RinovyxOrderReadCapabilityPort = Object.freeze({
    async readOrder(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string
    ) {
      if (!active) throw new RinovyxOrderReadCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }

      const orders = await transaction.query<RinovyxOrderRecord>(
        `SELECT orders.order_id::text AS order_id, orders.customer_id::text AS customer_id,
                orders.status, orders.fulfillment_status, orders.order_origin,
                orders.acquisition_class_snapshot, orders.acquisition_channel_snapshot,
                orders.acquisition_actor_snapshot, orders.currency_code,
                orders.currency_minor_unit_exponent, orders.subtotal_minor_units::text,
                financial_snapshot.payable_total_minor_units::text AS payable_total_minor_units,
                orders.notes, orders.confirmed_at,
                COALESCE(
                  (SELECT extension.proposed_deadline_at
                     FROM public.rinovyx_delivery_deadline_extension_requests extension
                    WHERE extension.tenant_id = orders.tenant_id
                      AND extension.order_id = orders.order_id
                      AND extension.status = 'accepted'
                    ORDER BY extension.buyer_accepted_at DESC, extension.request_id DESC
                    LIMIT 1),
                  (SELECT event.occurred_at + interval '72 hours'
                     FROM public.rinovyx_deposit_ledger_events event
                    WHERE event.tenant_id = orders.tenant_id
                      AND event.order_id = orders.order_id
                      AND event.event_type = 'deposit_verified'
                    ORDER BY event.occurred_at, event.event_id
                    LIMIT 1)
                 ) AS seller_delivery_due_at,
                (SELECT CASE WHEN extension.status = 'pending' AND (
                               extension.expires_at <= clock_timestamp()
                               OR orders.status = 'cancelled' OR orders.cancelled_at IS NOT NULL
                               OR orders.fulfillment_status IN ('dispatched','completed')
                               OR EXISTS (
                                 SELECT 1 FROM public.rinovyx_delivery_confirmation_workflows workflow
                                  WHERE workflow.tenant_id = orders.tenant_id AND workflow.order_id = orders.order_id
                               )
                             ) THEN 'expired' ELSE extension.status END
                   FROM public.rinovyx_delivery_deadline_extension_requests extension
                  WHERE extension.tenant_id = orders.tenant_id AND extension.order_id = orders.order_id
                  ORDER BY extension.requested_at DESC, extension.request_id DESC LIMIT 1)
                  AS seller_delivery_deadline_extension_status,
                orders.fulfilled_at, orders.buyer_received_at,
                EXISTS (SELECT 1 FROM public.rinovyx_order_payment_receipts payment_receipt
                         WHERE payment_receipt.tenant_id = orders.tenant_id
                           AND payment_receipt.order_id = orders.order_id) AS payment_receipt_recorded,
                orders.cancelled_at, orders.created_at, orders.updated_at
           FROM orders
           LEFT JOIN rinovyx_order_financial_snapshots AS financial_snapshot
             ON financial_snapshot.tenant_id = orders.tenant_id
            AND financial_snapshot.order_id = orders.order_id
          WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid
            AND (orders.order_origin IS DISTINCT FROM 'storefront' OR EXISTS (
              SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
               WHERE verified.tenant_id = orders.tenant_id
                 AND verified.order_id = orders.order_id
                 AND verified.event_type = 'deposit_verified'
            ))`,
        [context.tenantId, orderId]
      );
      if (!orders[0]) return null;

      const items = await transaction.query<RinovyxOrderItemRecord>(
        `SELECT order_item_id::text AS order_item_id, product_id::text AS product_id,
                product_name_snapshot, sku_snapshot, quantity,
                unit_price_minor_units::text, line_total_minor_units::text,
                currency_code, currency_minor_unit_exponent
           FROM order_items
          WHERE tenant_id = $1 AND order_id = $2::uuid
          ORDER BY created_at ASC, order_item_id ASC`,
        [context.tenantId, orderId]
      );
      return { order: orders[0], items };
    },

    async readOrders(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      status: RinovyxOrderStatus | null
    ) {
      if (!active) throw new RinovyxOrderReadCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (status !== null && !ORDER_STATUSES.has(status)) {
        throw new TypeError("Order status is invalid.");
      }
      return transaction.query<RinovyxOrderRecord>(
        `SELECT orders.order_id::text AS order_id, orders.customer_id::text AS customer_id,
                orders.status, orders.fulfillment_status, orders.order_origin, orders.acquisition_class_snapshot,
                orders.acquisition_channel_snapshot, orders.acquisition_actor_snapshot,
                orders.currency_code, orders.currency_minor_unit_exponent,
                orders.subtotal_minor_units::text,
                financial_snapshot.payable_total_minor_units::text AS payable_total_minor_units,
                orders.notes, orders.confirmed_at,
                COALESCE(
                  (SELECT extension.proposed_deadline_at
                     FROM public.rinovyx_delivery_deadline_extension_requests extension
                    WHERE extension.tenant_id = orders.tenant_id
                      AND extension.order_id = orders.order_id
                      AND extension.status = 'accepted'
                    ORDER BY extension.buyer_accepted_at DESC, extension.request_id DESC
                    LIMIT 1),
                  (SELECT event.occurred_at + interval '72 hours'
                     FROM public.rinovyx_deposit_ledger_events event
                    WHERE event.tenant_id = orders.tenant_id
                      AND event.order_id = orders.order_id
                      AND event.event_type = 'deposit_verified'
                    ORDER BY event.occurred_at, event.event_id
                    LIMIT 1)
                 ) AS seller_delivery_due_at,
                (SELECT CASE WHEN extension.status = 'pending' AND (
                               extension.expires_at <= clock_timestamp()
                               OR orders.status = 'cancelled' OR orders.cancelled_at IS NOT NULL
                               OR orders.fulfillment_status IN ('dispatched','completed')
                               OR EXISTS (
                                 SELECT 1 FROM public.rinovyx_delivery_confirmation_workflows workflow
                                  WHERE workflow.tenant_id = orders.tenant_id AND workflow.order_id = orders.order_id
                               )
                             ) THEN 'expired' ELSE extension.status END
                   FROM public.rinovyx_delivery_deadline_extension_requests extension
                  WHERE extension.tenant_id = orders.tenant_id AND extension.order_id = orders.order_id
                  ORDER BY extension.requested_at DESC, extension.request_id DESC LIMIT 1)
                  AS seller_delivery_deadline_extension_status,
                orders.fulfilled_at, orders.buyer_received_at,
                EXISTS (SELECT 1 FROM public.rinovyx_order_payment_receipts payment_receipt
                         WHERE payment_receipt.tenant_id = orders.tenant_id
                           AND payment_receipt.order_id = orders.order_id) AS payment_receipt_recorded,
                orders.cancelled_at, orders.created_at, orders.updated_at
           FROM orders
           LEFT JOIN rinovyx_order_financial_snapshots AS financial_snapshot
             ON financial_snapshot.tenant_id = orders.tenant_id
            AND financial_snapshot.order_id = orders.order_id
          WHERE orders.tenant_id = $1 AND ($2::text IS NULL OR orders.status = $2)
            AND (orders.order_origin IS DISTINCT FROM 'storefront' OR EXISTS (
              SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
               WHERE verified.tenant_id = orders.tenant_id
                 AND verified.order_id = orders.order_id
                 AND verified.event_type = 'deposit_verified'
            ))
          ORDER BY orders.created_at DESC, orders.order_id DESC
          LIMIT 100`,
        [context.tenantId, status]
      );
    },

    async readBuyerShippingDetails(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string
    ) {
      if (!active) throw new RinovyxOrderReadCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }
      const rows = await transaction.query<{ shipping: RinovyxBuyerShippingDetailsCiphertext | null }>(
        "SELECT public.rinovyx_get_storefront_buyer_shipping_details_ciphertext($1, $2::uuid) AS shipping",
        [context.tenantId, orderId]
      );
      return rows[0]?.shipping ?? null;
    },

    async readFulfillment(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string
    ) {
      if (!active) throw new RinovyxOrderReadCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }
      const orders = await transaction.query<{
        status: RinovyxOrderStatus;
        fulfillment_status: "not_started" | "preparing" | "dispatched" | "completed";
      }>(
        `SELECT orders.status, orders.fulfillment_status FROM orders
          WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid
            AND (orders.order_origin IS DISTINCT FROM 'storefront' OR EXISTS (
              SELECT 1 FROM public.rinovyx_deposit_ledger_events verified
               WHERE verified.tenant_id = orders.tenant_id
                 AND verified.order_id = orders.order_id
                 AND verified.event_type = 'deposit_verified'
            ))`,
        [context.tenantId, orderId]
      );
      if (!orders[0]) return null;
      const events = await transaction.query<{
        previous_status: string;
        new_status: string;
        note: string | null;
        occurred_at: Date | string;
      }>(
        `SELECT previous_status, new_status, note, occurred_at
           FROM rinovyx_order_fulfillment_events
          WHERE tenant_id = $1 AND order_id = $2::uuid
          ORDER BY occurred_at, event_id`,
        [context.tenantId, orderId]
      );
      return { current: orders[0], events };
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-order-read-operations",
    version: "1.0.0",
    dependencies: ["rinovyx-order-fulfillment"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });

  return Object.freeze({ module, port });
}
