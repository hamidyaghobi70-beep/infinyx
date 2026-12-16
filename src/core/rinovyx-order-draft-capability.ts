import { randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export interface RinovyxDraftOrderItemInput {
  readonly productId: string;
  readonly quantity: number;
}

export interface RinovyxCreateDraftOrderInput {
  readonly customerId: string | null;
  readonly notes: string | null;
  readonly items: readonly RinovyxDraftOrderItemInput[];
}

export type RinovyxCreateDraftOrderResult =
  | "created"
  | "currency_required"
  | "customer_not_found"
  | "products_unavailable";

export interface RinovyxUpdateDraftOrderInput {
  readonly customerId?: string | null;
  readonly notes?: string | null;
  readonly items?: readonly RinovyxDraftOrderItemInput[];
}

export type RinovyxUpdateDraftOrderResult =
  | "updated"
  | "not_found"
  | "not_draft"
  | "customer_not_found"
  | "products_unavailable";

export interface RinovyxOrderDraftCapabilityPort {
  createDraftOrder(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string,
    input: RinovyxCreateDraftOrderInput
  ): Promise<RinovyxCreateDraftOrderResult>;
  updateDraftOrder(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string,
    input: RinovyxUpdateDraftOrderInput
  ): Promise<RinovyxUpdateDraftOrderResult>;
}

export class RinovyxOrderDraftCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX order-draft capability is not running.");
    this.name = "RinovyxOrderDraftCapabilityUnavailableError";
  }
}

interface ProductSnapshot {
  readonly product_id: string;
  readonly name: string;
  readonly sku: string | null;
  readonly price_minor_units: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_MINOR_DIGITS = 15;

function validateItems(items: readonly RinovyxDraftOrderItemInput[]): void {
  if (!Array.isArray(items) || items.length < 1 || items.length > 50) {
    throw new TypeError("Draft order items must contain between 1 and 50 entries.");
  }
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== "object" || !UUID.test(item.productId) ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 ||
        item.quantity > 2147483647 || seen.has(item.productId)) {
      throw new TypeError("Draft order item is invalid.");
    }
    seen.add(item.productId);
  }
}

function validateNotes(notes: string | null): void {
  if (notes !== null && (typeof notes !== "string" || notes !== notes.trim() ||
      notes.length > 1000 || /[\u0000-\u001f\u007f-\u009f]/u.test(notes))) {
    throw new TypeError("Draft order notes are invalid.");
  }
}

function maximumMinorUnits(exponent: number): bigint {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 6) {
    throw new RangeError("Store currency exponent is invalid.");
  }
  return (10n ** BigInt(MAX_MINOR_DIGITS) * (10n ** BigInt(exponent))) - 1n;
}

async function resolveSnapshots(
  transaction: TenantTransaction,
  tenantId: string,
  items: readonly RinovyxDraftOrderItemInput[],
  exponent: number
): Promise<{ snapshots: Array<{ item: RinovyxDraftOrderItemInput; product: ProductSnapshot; line: string }>; total: string } | null> {
  const products = await transaction.query<ProductSnapshot>(
    `SELECT product_id::text AS product_id, name, sku, price_minor_units::text
       FROM products WHERE tenant_id = $1 AND archived_at IS NULL
        AND availability_status = 'active'
        AND product_id = ANY($2::uuid[])`,
    [tenantId, items.map(item => item.productId)]
  );
  if (products.length !== items.length) return null;
  const byId = new Map(products.map(product => [product.product_id, product]));
  const limit = maximumMinorUnits(exponent);
  let total = 0n;
  const snapshots = items.map(item => {
    const product = byId.get(item.productId);
    if (!product) throw new Error("Resolved product set changed unexpectedly.");
    const line = BigInt(product.price_minor_units) * BigInt(item.quantity);
    if (line > limit) throw new RangeError("order_total_limit");
    total += line;
    if (total > limit) throw new RangeError("order_total_limit");
    return { item, product, line: line.toString() };
  });
  return { snapshots, total: total.toString() };
}

export function createRinovyxOrderDraftCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxOrderDraftCapabilityPort;
} {
  let active = false;
  const port: RinovyxOrderDraftCapabilityPort = Object.freeze({
    async createDraftOrder(\n      transaction: TenantTransaction, principal: AuthenticatedPrincipal, orderId: string,\n      input: RinovyxCreateDraftOrderInput\n    ) {
      if (!active) throw new RinovyxOrderDraftCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (!UUID.test(orderId)) throw new TypeError("orderId must be a UUID.");
      if (!input || typeof input !== "object") throw new TypeError("Draft order input is invalid.");
      if (input.customerId !== null && !UUID.test(input.customerId)) {
        throw new TypeError("customerId must be a UUID or null.");
      }
      validateNotes(input.notes);
      validateItems(input.items);

      const stores = await transaction.query<{
        currency_code: string | null;
        currency_minor_unit_exponent: number | null;
      }>(
        "SELECT currency_code, currency_minor_unit_exponent FROM tenants WHERE id = $1",
        [context.tenantId]
      );
      const currencyCode = stores[0]?.currency_code;
      const exponent = stores[0]?.currency_minor_unit_exponent;
      if (!currencyCode || exponent === null || exponent === undefined) return "currency_required";
      const maximumMinorUnits = maximumMinorUnitsFor(exponent);

      let campaignId: string | null = null;
      if (input.customerId !== null) {
        const customers = await transaction.query<{ customer_id: string; campaign_id: string | null }>(
          `SELECT customer_id::text AS customer_id, campaign_id::text AS campaign_id
             FROM customers
            WHERE tenant_id = $1 AND customer_id = $2::uuid AND archived_at IS NULL`,
          [context.tenantId, input.customerId]
        );
        if (customers.length !== 1) return "customer_not_found";
        campaignId = customers[0]!.campaign_id;
      }

      const resolved = await resolveSnapshots(transaction, context.tenantId, input.items, exponent);
      if (!resolved) return "products_unavailable";
      if (BigInt(resolved.total) > maximumMinorUnits) throw new RangeError("order_total_limit");

      await transaction.query(
        `INSERT INTO orders
           (order_id, tenant_id, customer_id, campaign_id, status, currency_code,
            currency_minor_unit_exponent, subtotal_minor_units, total_minor_units, notes, order_origin)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'draft', $5, $6, $7, $7, $8, 'merchant_panel')`,
        [orderId, context.tenantId, input.customerId, campaignId, currencyCode, exponent, resolved.total, input.notes]
      );
      for (const snapshot of resolved.snapshots) {
        await transaction.query(
          `INSERT INTO order_items
             (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
              sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
              currency_code, currency_minor_unit_exponent)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9, $10, $11)`,
          [randomUUID(), context.tenantId, orderId, snapshot.product.product_id,
           snapshot.product.name, snapshot.product.sku, snapshot.item.quantity,
           snapshot.product.price_minor_units, snapshot.line, currencyCode, exponent]
        );
      }
      return "created";
    },

    async updateDraftOrder(\n      transaction: TenantTransaction, principal: AuthenticatedPrincipal, orderId: string,\n      input: RinovyxUpdateDraftOrderInput\n    ) {
      if (!active) throw new RinovyxOrderDraftCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (!UUID.test(orderId)) throw new TypeError("orderId must be a UUID.");
      if (!input || typeof input !== "object" ||
          !Object.keys(input).length ||
          Object.keys(input).some(key => !["customerId", "notes", "items"].includes(key))) {
        throw new TypeError("Draft order update is invalid.");
      }
      if (input.customerId !== undefined && input.customerId !== null && !UUID.test(input.customerId)) {
        throw new TypeError("customerId must be a UUID or null.");
      }
      if (input.notes !== undefined) validateNotes(input.notes);
      if (input.items !== undefined) validateItems(input.items);

      const locked = await transaction.query<{
        order_id: string; customer_id: string | null; campaign_id: string | null;
        status: string; currency_code: string; currency_minor_unit_exponent: number;
        subtotal_minor_units: string; notes: string | null;
      }>(
        `SELECT order_id::text AS order_id, customer_id::text AS customer_id,
                campaign_id::text AS campaign_id, status, currency_code,
                currency_minor_unit_exponent, subtotal_minor_units::text, notes
           FROM orders
          WHERE tenant_id = $1 AND order_id = $2::uuid
          FOR UPDATE`,
        [context.tenantId, orderId]
      );
      const order = locked[0];
      if (!order) return "not_found";
      if (order.status !== "draft") return "not_draft";

      const nextCustomer = input.customerId === undefined ? order.customer_id : input.customerId;
      let nextCampaignId = order.campaign_id;
      if (nextCustomer === null) nextCampaignId = null;
      else if (input.customerId !== undefined) {
        const customers = await transaction.query<{ customer_id: string; campaign_id: string | null }>(
          `SELECT customer_id::text AS customer_id, campaign_id::text AS campaign_id
             FROM customers
            WHERE tenant_id = $1 AND customer_id = $2::uuid AND archived_at IS NULL`,
          [context.tenantId, nextCustomer]
        );
        if (customers.length !== 1) return "customer_not_found";
        nextCampaignId = customers[0]!.campaign_id;
      }

      let total = order.subtotal_minor_units;
      let snapshots: Awaited<ReturnType<typeof resolveSnapshots>> = null;
      if (input.items !== undefined) {
        snapshots = await resolveSnapshots(
          transaction, context.tenantId, input.items, order.currency_minor_unit_exponent
        );
        if (!snapshots) return "products_unavailable";
        total = snapshots.total;
      }
      await transaction.query(
        `UPDATE orders
            SET customer_id = $1::uuid, campaign_id = $2::uuid, notes = $3,
                subtotal_minor_units = $4, total_minor_units = $4, updated_at = now()
          WHERE tenant_id = $5 AND order_id = $6::uuid`,
        [nextCustomer ?? null, nextCampaignId, input.notes === undefined ? order.notes : input.notes,
         total, context.tenantId, orderId]
      );
      if (snapshots) {
        await transaction.query(
          "DELETE FROM order_items WHERE tenant_id = $1 AND order_id = $2::uuid",
          [context.tenantId, orderId]
        );
        for (const snapshot of snapshots.snapshots) {
          await transaction.query(
            `INSERT INTO order_items
               (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
                sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
                currency_code, currency_minor_unit_exponent)
             VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9, $10, $11)`,
            [randomUUID(), context.tenantId, orderId, snapshot.product.product_id,
             snapshot.product.name, snapshot.product.sku, snapshot.item.quantity,
             snapshot.product.price_minor_units, snapshot.line, order.currency_code,
             order.currency_minor_unit_exponent]
          );
        }
      }
      return "updated";
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-order-draft-operations",
    version: "1.0.0",
    dependencies: ["rinovyx-order-fulfillment"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}

function maximumMinorUnitsFor(exponent: number): bigint {
  return maximumMinorUnits(exponent);
}

