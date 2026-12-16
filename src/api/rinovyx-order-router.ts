import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { MerchantSuspendedError, TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import { decryptBuyerContactField } from "../security/rinovyx-buyer-contact-encryption.js";
import type { RinovyxOrderReadCapabilityPort } from "../core/rinovyx-order-read-capability.js";
import type { RinovyxOrderDraftCapabilityPort } from "../core/rinovyx-order-draft-capability.js";
import type { RinovyxOrderInventoryCapabilityPort } from "../core/rinovyx-order-inventory-capability.js";
import type { RinovyxOrderPaymentReceiptCapabilityPort } from "../core/rinovyx-order-payment-receipt-capability.js";
import { RinovyxOrderPaymentReceiptCapabilityUnavailableError } from "../core/rinovyx-order-payment-receipt-capability.js";
import type { RinovyxOrderStateTransitionCapabilityPort } from "../core/rinovyx-order-state-transition-capability.js";
import { RinovyxOrderStateTransitionCapabilityUnavailableError } from "../core/rinovyx-order-state-transition-capability.js";

type OrderStatus = "draft" | "confirmed" | "fulfilled" | "cancelled";
interface ProductSnapshotRow {
  readonly product_id: string;
  readonly name: string;
  readonly sku: string | null;
  readonly price_minor_units: string;
}
interface OrderRow {
  readonly order_id: string;
  readonly customer_id: string | null;
  readonly campaign_id?: string | null;
  readonly status: OrderStatus;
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
  readonly fulfilled_at: Date | string | null;
  readonly buyer_received_at?: Date | string | null;
  readonly cancelled_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}
interface ItemInput { productId: string; quantity: number; }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const MAX_MINOR_DIGITS = 15;

function tenantIdFrom(request: Request, response: Response): string | null {
  const value = request.query.tenantId;
  if (typeof value !== "string" || !value.trim() || value.length > 256 || CONTROL.test(value)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return value;
}
function objectBody(request: Request): Record<string, unknown> | null {
  const value: unknown = request.body;
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function optionalNotes(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length > 1000 || CONTROL.test(normalized) ? undefined : (normalized || null);
}
function parseItems(value: unknown): ItemInput[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) return null;
  const seen = new Set<string>();
  const items: ItemInput[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const item = entry as Record<string, unknown>;
    if (Object.keys(item).some(key => key !== "productId" && key !== "quantity") ||
        typeof item.productId !== "string" || !UUID.test(item.productId) ||
        !Number.isSafeInteger(item.quantity) || (item.quantity as number) < 1 ||
        (item.quantity as number) > 2147483647 || seen.has(item.productId)) return null;
    seen.add(item.productId);
    items.push({ productId: item.productId, quantity: item.quantity as number });
  }
  return items;
}
function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
function serialize(row: OrderRow) {
  return {
    orderId: row.order_id, customerId: row.customer_id, status: row.status, fulfillmentStatus: row.fulfillment_status, orderOrigin: row.order_origin ?? null,
    acquisitionClass: row.acquisition_class_snapshot ?? "unknown",
    acquisitionChannel: row.acquisition_channel_snapshot ?? null,
    acquisitionActor: row.acquisition_actor_snapshot ?? "unverified",
    currencyCode: row.currency_code,
    currencyMinorUnitExponent: row.currency_minor_unit_exponent,
    subtotal: formatMinor(row.subtotal_minor_units, row.currency_minor_unit_exponent),
    total: formatMinor(row.payable_total_minor_units ?? row.subtotal_minor_units, row.currency_minor_unit_exponent),
    notes: row.notes, confirmedAt: iso(row.confirmed_at),
    fulfilledAt: iso(row.fulfilled_at), buyerReceivedAt: iso(row.buyer_received_at ?? null), cancelledAt: iso(row.cancelled_at),
    createdAt: iso(row.created_at), updatedAt: iso(row.updated_at)
  };
}
function formatMinor(value: string, exponent: number): string {
  const minor = BigInt(value);
  if (exponent === 0) return minor.toString();
  const scale = 10n ** BigInt(exponent);
  return `${minor / scale}.${(minor % scale).toString().padStart(exponent, "0")}`;
}
function fail(response: Response, error: unknown): void {
  if (error instanceof RinovyxOrderPaymentReceiptCapabilityUnavailableError) {
    response.status(503).json({ error: "order_payment_receipt_capability_unavailable" });
  }
  else if (error instanceof RinovyxOrderStateTransitionCapabilityUnavailableError) response.status(503).json({ error: "order_state_transition_capability_unavailable" });
  else if (error instanceof MerchantSuspendedError) response.status(423).json({ error: "merchant_suspended" });
  else if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}
function maxMinor(exponent: number): bigint {
  return (10n ** BigInt(MAX_MINOR_DIGITS) * (10n ** BigInt(exponent))) - 1n;
}

/** Tenant-scoped Order API. Draft-only edits; confirmation freezes item snapshots and totals. */
export function createRinovyxOrderRouter(
  pool: Pool,
  orderReadCapability?: RinovyxOrderReadCapabilityPort,
  orderDraftCapability?: RinovyxOrderDraftCapabilityPort,
  orderInventoryCapability?: RinovyxOrderInventoryCapabilityPort,
  orderPaymentReceiptCapability?: RinovyxOrderPaymentReceiptCapabilityPort,
  orderStateTransitionCapability?: RinovyxOrderStateTransitionCapabilityPort
): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }
  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);


  router.get("/store/orders/:orderId", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" }); return;
    }
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "order.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async tx => {
        if (orderReadCapability) {
          return orderReadCapability.readOrder(tx, principal, orderId);
        }
        const orders = await tx.query<OrderRow>(
          `SELECT orders.order_id::text AS order_id, orders.customer_id::text AS customer_id, orders.status, orders.fulfillment_status, orders.order_origin,
                  orders.acquisition_class_snapshot, orders.acquisition_channel_snapshot, orders.acquisition_actor_snapshot,
                  orders.currency_code, orders.currency_minor_unit_exponent, orders.subtotal_minor_units::text,
                  financial_snapshot.payable_total_minor_units::text AS payable_total_minor_units,
                  orders.notes, orders.confirmed_at, orders.fulfilled_at, orders.buyer_received_at, orders.cancelled_at,
                  orders.created_at, orders.updated_at
             FROM orders
             LEFT JOIN rinovyx_order_financial_snapshots AS financial_snapshot
               ON financial_snapshot.tenant_id = orders.tenant_id
              AND financial_snapshot.order_id = orders.order_id
            WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid`,
          [tenantId, orderId]
        );
        if (!orders[0]) return null;
        const items = await tx.query<{
          order_item_id: string; product_id: string; product_name_snapshot: string;
          sku_snapshot: string | null; quantity: number; unit_price_minor_units: string;
          line_total_minor_units: string; currency_code: string; currency_minor_unit_exponent: number;
        }>(
          `SELECT order_item_id::text AS order_item_id, product_id::text AS product_id,
                  product_name_snapshot, sku_snapshot, quantity,
                  unit_price_minor_units::text, line_total_minor_units::text,
                  currency_code, currency_minor_unit_exponent
             FROM order_items WHERE tenant_id = $1 AND order_id = $2::uuid
            ORDER BY created_at ASC, order_item_id ASC`,
          [tenantId, orderId]
        );
        return { order: orders[0], items };
      }
    }).then(result => {
      if (!result) { response.status(404).json({ error: "order_not_found" }); return; }
      response.status(200).json({
        order: serialize(result.order),
        items: result.items.map(item => ({
          orderItemId: item.order_item_id, productId: item.product_id,
          productName: item.product_name_snapshot, sku: item.sku_snapshot,
          quantity: item.quantity,
          unitPrice: formatMinor(item.unit_price_minor_units, item.currency_minor_unit_exponent),
          lineTotal: formatMinor(item.line_total_minor_units, item.currency_minor_unit_exponent),
          currencyCode: item.currency_code
        }))
      });
    }).catch(error => fail(response, error));
  });

  router.get("/store/orders", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const status = request.query.status;
    if (status !== undefined && !["draft", "confirmed", "fulfilled", "cancelled"].includes(String(status))) {
      response.status(400).json({ error: "invalid_order_status" }); return;
    }
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "order.read", audit: { sink: auditSink, correlationId: randomUUID() },
      execute: tx => orderReadCapability
        ? orderReadCapability.readOrders(tx, principal, (status as OrderStatus | undefined) ?? null)
        : tx.query<OrderRow>(
          `SELECT orders.order_id::text AS order_id, orders.customer_id::text AS customer_id, orders.status, orders.order_origin,
                  orders.acquisition_class_snapshot, orders.acquisition_channel_snapshot, orders.acquisition_actor_snapshot,
                  orders.currency_code, orders.currency_minor_unit_exponent, orders.subtotal_minor_units::text,
                  financial_snapshot.payable_total_minor_units::text AS payable_total_minor_units,
                  orders.notes, orders.confirmed_at, orders.fulfilled_at, orders.buyer_received_at, orders.cancelled_at,
                  orders.created_at, orders.updated_at
             FROM orders
             LEFT JOIN rinovyx_order_financial_snapshots AS financial_snapshot
               ON financial_snapshot.tenant_id = orders.tenant_id
              AND financial_snapshot.order_id = orders.order_id
            WHERE orders.tenant_id = $1 AND ($2::text IS NULL OR orders.status = $2)
            ORDER BY orders.created_at DESC, orders.order_id DESC LIMIT 100`,
          [tenantId, status ?? null]
        )
    }).then(rows => response.status(200).json({ orders: rows.map(serialize) }))
      .catch(error => fail(response, error));
  });

  router.get("/store/orders/:orderId/buyer-contact", (request: Request, response: Response): void => {
    response.setHeader("Cache-Control", "no-store");
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" });
      return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "order.buyer_contact.read", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const rows = await tx.query<{ contact: {
          name: string; email: string | null; phone: string | null; notes: string | null;
        } | null }>(
          "SELECT public.rinovyx_get_storefront_buyer_contact_ciphertext($1, $2::uuid) AS contact",
          [tenantId, orderId]
        );
        const contact = rows[0]?.contact ?? null;
        if (!contact) return { kind: "missing" as const };
        if (typeof contact.name !== "string" ||
            (contact.email !== null && typeof contact.email !== "string") ||
            (contact.phone !== null && typeof contact.phone !== "string") ||
            (contact.notes !== null && typeof contact.notes !== "string")) {
          return { kind: "encryption_unavailable" as const };
        }

        let buyerContact: {
          name: string | null;
          email: string | null;
          phone: string | null;
          notes: string | null;
        };
        try {
          buyerContact = {
            name: decryptBuyerContactField(contact.name, "name"),
            email: decryptBuyerContactField(contact.email, "email"),
            phone: decryptBuyerContactField(contact.phone, "phone"),
            notes: decryptBuyerContactField(contact.notes, "notes")
          };
        } catch {
          return { kind: "encryption_unavailable" as const };
        }

        // Record the successful PII disclosure in the same transaction. The
        // audit contains actor, tenant, order and purpose, never contact values.
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "buyer_contact.read",
          resourceId: orderId
        }, tx);
        return { kind: "available" as const, buyerContact };
      }
    }).then(result => {
      if (result.kind === "missing") {
        response.status(404).json({ error: "buyer_contact_not_available" });
        return;
      }
      if (result.kind === "encryption_unavailable") {
        response.status(503).json({ error: "buyer_contact_encryption_unavailable" });
        return;
      }
      response.status(200).json({ buyerContact: result.buyerContact });
    }).catch(error => fail(response, error));
  });

  router.post("/store/orders", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const body = objectBody(request);
    const allowed = new Set(["customerId", "notes", "items"]);
    if (!body || Object.keys(body).some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_order_fields" }); return;
    }
    const customerId = body.customerId === undefined || body.customerId === null ? null : body.customerId;
    const notes = body.notes === undefined ? null : optionalNotes(body.notes);
    const items = parseItems(body.items);
    if ((customerId !== null && (typeof customerId !== "string" || !UUID.test(customerId))) ||
        notes === undefined || !items) {
      response.status(400).json({ error: "invalid_order_fields" }); return;
    }
    const orderId = randomUUID();
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "order.create", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        if (orderDraftCapability) {
          const result = await orderDraftCapability.createDraftOrder(tx, principal, orderId, {
            customerId, notes, items
          });
          if (result === "created") {
            await recordSecurityAuditEvent(auditSink, {
              type: "privileged.action", outcome: "succeeded", correlationId,
              actorUserId: principal.userId, tenantId, resourceType: "order", resourceId: orderId
            }, tx);
          }
          return result;
        }

        let attributedCampaignId: string | null = null;
        const stores = await tx.query<{ currency_code: string | null; currency_minor_unit_exponent: number | null }>(
          "SELECT currency_code, currency_minor_unit_exponent FROM tenants WHERE id = $1", [tenantId]
        );
        const currencyCode = stores[0]?.currency_code;
        const exponent = stores[0]?.currency_minor_unit_exponent;
        if (!currencyCode || exponent === null || exponent === undefined) return "currency_required" as const;
        if (customerId !== null) {
          const customers = await tx.query<{ customer_id: string; campaign_id: string | null }>(
            "SELECT customer_id::text AS customer_id, campaign_id::text AS campaign_id FROM customers WHERE tenant_id = $1 AND customer_id = $2::uuid AND archived_at IS NULL",
            [tenantId, customerId]
          );
          if (customers.length !== 1) return "customer_not_found" as const;
          attributedCampaignId = customers[0]!.campaign_id;
        }
        const products = await tx.query<ProductSnapshotRow>(
          `SELECT product_id::text AS product_id, name, sku, price_minor_units::text
             FROM products WHERE tenant_id = $1 AND archived_at IS NULL
              AND availability_status = 'active'
              AND product_id = ANY($2::uuid[])`,
          [tenantId, items.map(item => item.productId)]
        );
        if (products.length !== items.length) return "products_unavailable" as const;
        const byId = new Map(products.map(product => [product.product_id, product]));
        const limit = maxMinor(exponent);
        let subtotal = 0n;
        const snapshots = items.map(item => {
          const product = byId.get(item.productId)!;
          const unit = BigInt(product.price_minor_units);
          const line = unit * BigInt(item.quantity);
          if (line > limit) throw new RangeError("order_total_limit");
          subtotal += line;
          if (subtotal > limit) throw new RangeError("order_total_limit");
          return { ...item, product, line: line.toString() };
        });
        await tx.query(
          `INSERT INTO orders
             (order_id, tenant_id, customer_id, campaign_id, status, currency_code,
              currency_minor_unit_exponent, subtotal_minor_units, total_minor_units, notes, order_origin)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'draft', $5, $6, $7, $7, $8, 'merchant_panel')`,
          [orderId, tenantId, customerId, attributedCampaignId, currencyCode, exponent, subtotal.toString(), notes]
        );
        for (const snapshot of snapshots) {
          await tx.query(
            `INSERT INTO order_items
               (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
                sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
                currency_code, currency_minor_unit_exponent)
             VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9, $10, $11)`,
            [randomUUID(), tenantId, orderId, snapshot.product.product_id, snapshot.product.name,
             snapshot.product.sku, snapshot.quantity, snapshot.product.price_minor_units,
             snapshot.line, currencyCode, exponent]
          );
        }
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId, resourceType: "order", resourceId: orderId
        }, tx);
        return "created" as const;
      }
    }).then(result => {
      if (result === "currency_required") response.status(409).json({ error: "store_currency_required" });
      else if (result === "customer_not_found") response.status(404).json({ error: "active_customer_not_found" });
      else if (result === "products_unavailable") response.status(409).json({ error: "active_products_required" });
      else response.status(201).json({ orderId, status: "draft" });
    }).catch(error => {
      if (error instanceof RangeError) response.status(400).json({ error: "order_amount_limit_exceeded" });
      else fail(response, error);
    });
  });

  router.patch("/store/orders/:orderId", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" }); return;
    }
    const body = objectBody(request);
    const allowed = new Set(["customerId", "notes", "items"]);
    const keys = body ? Object.keys(body) : [];
    if (!body || keys.length === 0 || keys.some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_order_fields" }); return;
    }
    const customerId = Object.hasOwn(body, "customerId")
      ? (body.customerId === null ? null : body.customerId) : undefined;
    const notes = Object.hasOwn(body, "notes") ? optionalNotes(body.notes) : undefined;
    const items = Object.hasOwn(body, "items") ? parseItems(body.items) : undefined;
    if ((customerId !== undefined && customerId !== null &&
         (typeof customerId !== "string" || !UUID.test(customerId))) ||
        (Object.hasOwn(body, "notes") && notes === undefined) ||
        (Object.hasOwn(body, "items") && !items)) {
      response.status(400).json({ error: "invalid_order_fields" }); return;
    }
    const itemsForUpdate: ItemInput[] | undefined = items ?? undefined;
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "order.update", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        if (orderDraftCapability) {
          const update: {
            customerId?: string | null;
            notes?: string | null;
            items?: ItemInput[];
          } = {};
          if (customerId !== undefined) update.customerId = customerId;
          if (Object.hasOwn(body, "notes")) update.notes = notes ?? null;
          if (itemsForUpdate !== undefined) update.items = itemsForUpdate;
          const result = await orderDraftCapability.updateDraftOrder(tx, principal, orderId, update);
          if (result === "updated") {
            await recordSecurityAuditEvent(auditSink, {
              type: "privileged.action", outcome: "succeeded", correlationId,
              actorUserId: principal.userId, tenantId, resourceType: "order", resourceId: orderId
            }, tx);
          }
          return result;
        }

        const locked = await tx.query<OrderRow>(
          `SELECT order_id::text AS order_id, customer_id::text AS customer_id,
                  campaign_id::text AS campaign_id, status,
                  currency_code, currency_minor_unit_exponent, subtotal_minor_units::text,
                  notes, confirmed_at, fulfilled_at, cancelled_at, created_at, updated_at
             FROM orders WHERE tenant_id = $1 AND order_id = $2::uuid FOR UPDATE`,
          [tenantId, orderId]
        );
        const order = locked[0];
        if (!order) return "not_found" as const;
        if (order.status !== "draft") return "not_draft" as const;
        const nextCustomer = customerId === undefined ? order.customer_id : customerId;
        let nextCampaignId: string | null = order.campaign_id ?? null;
        if (nextCustomer === null) {
          nextCampaignId = null;
        } else if (nextCustomer !== undefined) {
          const valid = await tx.query<{ customer_id: string; campaign_id: string | null }>(
            "SELECT customer_id::text AS customer_id, campaign_id::text AS campaign_id FROM customers WHERE tenant_id = $1 AND customer_id = $2::uuid AND archived_at IS NULL",
            [tenantId, nextCustomer]
          );
          if (valid.length !== 1) return "customer_not_found" as const;
          nextCampaignId = valid[0]!.campaign_id;
        }
        let total = BigInt(order.subtotal_minor_units);
        let snapshots: Array<{ product: ProductSnapshotRow; quantity: number; line: string }> | null = null;
        if (itemsForUpdate !== undefined) {
          const products = await tx.query<ProductSnapshotRow>(
            `SELECT product_id::text AS product_id, name, sku, price_minor_units::text
               FROM products WHERE tenant_id = $1 AND archived_at IS NULL
              AND availability_status = 'active'
              AND product_id = ANY($2::uuid[])`,
            [tenantId, itemsForUpdate.map(item => item.productId)]
          );
          if (products.length !== itemsForUpdate.length) return "products_unavailable" as const;
          const byId = new Map(products.map(product => [product.product_id, product]));
          const limit = maxMinor(order.currency_minor_unit_exponent);
          total = 0n;
          snapshots = itemsForUpdate.map(item => {
            const product = byId.get(item.productId)!;
            const line = BigInt(product.price_minor_units) * BigInt(item.quantity);
            if (line > limit) throw new RangeError("order_total_limit");
            total += line;
            if (total > limit) throw new RangeError("order_total_limit");
            return { product, quantity: item.quantity, line: line.toString() };
          });
        }
        await tx.query(
          `UPDATE orders SET customer_id = $1::uuid, campaign_id = $2::uuid, notes = $3,
                  subtotal_minor_units = $4, total_minor_units = $4, updated_at = now()
            WHERE tenant_id = $5 AND order_id = $6::uuid`,
          [nextCustomer ?? null, nextCampaignId, notes === undefined ? order.notes : notes,
           total.toString(), tenantId, orderId]
        );
        if (snapshots) {
          await tx.query("DELETE FROM order_items WHERE tenant_id = $1 AND order_id = $2::uuid", [tenantId, orderId]);
          for (const item of snapshots) {
            await tx.query(
              `INSERT INTO order_items
                 (order_item_id, tenant_id, order_id, product_id, product_name_snapshot,
                  sku_snapshot, quantity, unit_price_minor_units, line_total_minor_units,
                  currency_code, currency_minor_unit_exponent)
               VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9, $10, $11)`,
              [randomUUID(), tenantId, orderId, item.product.product_id, item.product.name,
               item.product.sku, item.quantity, item.product.price_minor_units, item.line,
               order.currency_code, order.currency_minor_unit_exponent]
            );
          }
        }
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId, resourceType: "order", resourceId: orderId
        }, tx);
        return "updated" as const;
      }
    }).then(result => {
      if (result === "not_found") response.status(404).json({ error: "order_not_found" });
      else if (result === "not_draft") response.status(409).json({ error: "order_not_editable" });
      else if (result === "customer_not_found") response.status(404).json({ error: "active_customer_not_found" });
      else if (result === "products_unavailable") response.status(409).json({ error: "active_products_required" });
      else response.status(200).json({ status: "updated" });
    }).catch(error => {
      if (error instanceof RangeError) response.status(400).json({ error: "order_amount_limit_exceeded" });
      else fail(response, error);
    });
  });


  /**
   * Records the seller's attestation that the buyer paid the seller directly.
   * RINOVYX does not receive or verify buyer funds. This event is sale evidence
   * for commission accounting only; it does not create a 24-hour finance-review
   * job, platform receivable, payment confirmation, or suspension.
   */
  router.post("/store/orders/:orderId/payment-receipt", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" }); return;
    }
    const body = objectBody(request);
    const allowed = new Set(["idempotencyKey"]);
    if (!body || Object.keys(body).length !== 1 ||
        Object.keys(body).some(key => !allowed.has(key)) ||
        typeof body.idempotencyKey !== "string" ||
        !/^[A-Za-z0-9._:-]{16,128}$/u.test(body.idempotencyKey)) {
      response.status(400).json({ error: "invalid_payment_receipt_request" }); return;
    }
    const idempotencyKey = body.idempotencyKey;
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "order.payment.receipt.record",
      audit: { sink: auditSink, correlationId },
      execute: async tx => {
        if (orderPaymentReceiptCapability) {
          const result = await orderPaymentReceiptCapability.recordSellerPaymentReceipt(
            tx, principal, orderId, idempotencyKey
          );
          if (result.kind === "recorded" && !result.replay) {
            await recordSecurityAuditEvent(auditSink, {
              type: "privileged.action", outcome: "succeeded", correlationId,
              actorUserId: principal.userId, tenantId,
              resourceType: "rinovyx.order_payment_receipt", resourceId: result.receipt.receipt_id
            }, tx);
          }
          return result;
        }
        const orders = await tx.query<{
          status: OrderStatus; total_minor_units: string;
          currency_code: string; currency_minor_unit_exponent: number;
          financial_snapshot_id: string | null; calculation_version: string | null;
          payable_total_minor_units: string | null;
        }>(
          `SELECT orders.status, orders.total_minor_units::text, orders.currency_code,
                  orders.currency_minor_unit_exponent,
                  snapshot.snapshot_id::text AS financial_snapshot_id,
                  snapshot.calculation_version,
                  snapshot.payable_total_minor_units::text AS payable_total_minor_units
             FROM orders
             LEFT JOIN rinovyx_order_financial_snapshots AS snapshot
               ON snapshot.tenant_id = orders.tenant_id AND snapshot.order_id = orders.order_id
            WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid
            FOR UPDATE OF orders`,
          [tenantId, orderId]
        );
        const order = orders[0];
        if (!order) return { kind: "not_found" as const };
        if (order.status !== "confirmed" && order.status !== "fulfilled") {
          return { kind: "order_not_payable" as const };
        }

        const existing = await tx.query<{
          receipt_id: string; order_id: string; received_at: Date | string;
          amount_minor_units: string; currency_code: string;
          currency_minor_unit_exponent: number; idempotency_key: string;
        }>(
          `SELECT receipt_id::text, order_id::text, received_at,
                  amount_minor_units::text, currency_code,
                  currency_minor_unit_exponent, idempotency_key
             FROM rinovyx_order_payment_receipts
            WHERE tenant_id = $1 AND (order_id = $2::uuid OR idempotency_key = $3)
            LIMIT 1`,
          [tenantId, orderId, idempotencyKey]
        );
        if (existing[0]) {
          if (existing[0].order_id === orderId && existing[0].idempotency_key === idempotencyKey) {
            return { kind: "recorded" as const, receipt: existing[0], replay: true };
          }
          return { kind: "conflict" as const };
        }

        const inserted = await tx.query<{
          receipt_id: string; order_id: string; received_at: Date | string;
          amount_minor_units: string; currency_code: string;
          currency_minor_unit_exponent: number; idempotency_key: string;
        }>(
          `INSERT INTO rinovyx_order_payment_receipts
             (receipt_id, tenant_id, order_id, amount_minor_units, currency_code,
              currency_minor_unit_exponent, recorded_by_user_id, idempotency_key,
              financial_snapshot_id, calculation_version)
           VALUES ($1::uuid, $2, $3::uuid, $4::bigint, $5, $6, $7::uuid, $8, $9::uuid, $10)
           ON CONFLICT DO NOTHING
           RETURNING receipt_id::text, order_id::text, received_at,
                     amount_minor_units::text, currency_code,
                     currency_minor_unit_exponent, idempotency_key`,
          [randomUUID(), tenantId, orderId,
           order.payable_total_minor_units ?? order.total_minor_units,
           order.currency_code, order.currency_minor_unit_exponent, principal.userId, idempotencyKey,
           order.financial_snapshot_id, order.calculation_version]
        );
        const receipt = inserted[0];
        if (!receipt) {
          return { kind: "conflict" as const };
        }
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action", outcome: "succeeded", correlationId,
          actorUserId: principal.userId, tenantId,
          resourceType: "rinovyx.order_payment_receipt", resourceId: receipt.receipt_id
        }, tx);
        return { kind: "recorded" as const, receipt, replay: false };
      }
    }).then(result => {
      if (result.kind === "not_found") response.status(404).json({ error: "order_not_found" });
      else if (result.kind === "order_not_payable") response.status(409).json({ error: "order_not_confirmed" });
      else if (result.kind === "conflict") response.status(409).json({ error: "payment_receipt_already_recorded_or_idempotency_conflict" });
      else response.status(result.replay ? 200 : 201).json({
        receipt: {
          receiptId: result.receipt.receipt_id,
          orderId: result.receipt.order_id,
          amountMinorUnits: result.receipt.amount_minor_units,
          currencyCode: result.receipt.currency_code,
          currencyMinorUnitExponent: result.receipt.currency_minor_unit_exponent,
          assertionType: "seller_full_payment",
          evidenceType: "seller_attestation",
          verificationState: "seller_reported_unverified",
          fundsFlow: "buyer_to_seller_direct",
          independentlyVerified: false,
          platformReceivedFunds: false,
          receivedAt: iso(result.receipt.received_at),
          reviewDueAt: null,
          dueAt: null
        },
        replayed: result.replay
      });
    }).catch(error => fail(response, error));
  });

  const transition = (action: "confirm" | "fulfill" | "cancel") =>
    (request: Request, response: Response): void => {
      const principal = getAuthenticatedPrincipal(request);
      if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
      const tenantId = tenantIdFrom(request, response);
      if (!tenantId) return;
      const orderId = request.params.orderId;
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        response.status(400).json({ error: "invalid_order_id" }); return;
      }
      const correlationId = randomUUID();
      void runAuthorizedTenantOperation({
        pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
        permission: action === "cancel" ? "order.cancel" : "order.update",
        audit: { sink: auditSink, correlationId },
        execute: async tx => {
          if (action === "fulfill" && !orderStateTransitionCapability) {
            const fulfillment = await tx.query<{ status: OrderStatus; fulfillment_status: string }>(
              "SELECT status, fulfillment_status FROM orders WHERE tenant_id = $1 AND order_id = $2::uuid FOR UPDATE",
              [tenantId, orderId]
            );
            const current = fulfillment[0];
            if (!current || current.fulfillment_status !== "completed") return "not_transitionable" as const;
            if (current.status === "fulfilled") return "updated" as const;
          }
          if (action === "confirm") {
            const locked = await tx.query<{
              status: OrderStatus; subtotal_minor_units: string; total_minor_units: string;
              currency_code: string; currency_minor_unit_exponent: number; order_origin: string | null;
            }>(
              `SELECT status, subtotal_minor_units::text, total_minor_units::text,
                      currency_code, currency_minor_unit_exponent, order_origin
                 FROM orders WHERE tenant_id = $1 AND order_id = $2::uuid FOR UPDATE`,
              [tenantId, orderId]
            );
            const order = locked[0];
            if (!order || order.status !== "draft") return "not_transitionable" as const;
            if (order.order_origin === "storefront") {
              const body = request.body && typeof request.body === "object" && !Array.isArray(request.body)
                ? request.body as Record<string, unknown> : null;
              if (!body || Object.keys(body).length !== 1 || body.confirmSubtotalOnly !== true) {
                return "financial_scope_ack_required" as const;
              }
            }
            const count = await tx.query<{ count: string }>(
              "SELECT count(*)::text AS count FROM order_items WHERE tenant_id = $1 AND order_id = $2::uuid",
              [tenantId, orderId]
            );
            if (Number(count[0]?.count ?? "0") < 1) return "empty" as const;
            if (orderInventoryCapability) {
              const reservation = await orderInventoryCapability.reserveOrderInventory(tx, principal, orderId);
              if (reservation !== "reserved") return reservation;
            } else {
              const orderLines = await tx.query<{ product_id: string; quantity: number }>(
                "SELECT product_id::text AS product_id, quantity FROM order_items WHERE tenant_id = $1 AND order_id = $2::uuid ORDER BY product_id ASC",
                [tenantId, orderId]
              );
              const stockProducts = await tx.query<{
                product_id: string; stock_quantity: number | null;
                availability_status: "active" | "out_of_stock" | "inactive";
                archived_at: Date | string | null;
              }>(
                "SELECT product_id::text AS product_id, stock_quantity, availability_status, archived_at FROM products WHERE tenant_id = $1 AND product_id = ANY($2::uuid[]) ORDER BY product_id ASC FOR UPDATE",
                [tenantId, orderLines.map(line => line.product_id)]
              );
              if (stockProducts.length !== orderLines.length) return "inventory_unavailable" as const;
              const productById = new Map(stockProducts.map(product => [product.product_id, product]));
              for (const line of orderLines) {
                const product = productById.get(line.product_id)!;
                if (product.archived_at !== null || product.availability_status !== "active") return "inventory_unavailable" as const;
                if (product.stock_quantity !== null && product.stock_quantity < line.quantity) return "insufficient_stock" as const;
              }
              for (const line of orderLines) {
                const product = productById.get(line.product_id)!;
                if (product.stock_quantity === null) continue;
                const nextQuantity = product.stock_quantity - line.quantity;
                const nextStatus = nextQuantity === 0 ? "out_of_stock" : "active";
                await tx.query("UPDATE products SET stock_quantity = $1, availability_status = $2, updated_at = now() WHERE tenant_id = $3 AND product_id = $4::uuid",
                  [nextQuantity, nextStatus, tenantId, line.product_id]);
                await tx.query("INSERT INTO rinovyx_inventory_events (event_id, tenant_id, product_id, actor_user_id, previous_stock_quantity, new_stock_quantity, previous_availability_status, new_availability_status, reason) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, 'order_reservation')",
                  [randomUUID(), tenantId, line.product_id, principal.userId, product.stock_quantity, nextQuantity, product.availability_status, nextStatus]);
                await tx.query("INSERT INTO rinovyx_order_stock_reservations (reservation_id, tenant_id, order_id, product_id, quantity) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5)",
                  [randomUUID(), tenantId, orderId, line.product_id, line.quantity]);
              }
            }
            const financialSnapshotId = randomUUID();
            if (order.order_origin === "storefront") {
              // OFG-02 evidence is append-only and must be inserted before its
              // immutable snapshot header. The FK is deferred until commit.
              const items = await tx.query<{
                order_item_id: string; line_total_minor_units: string;
              }>(
                `SELECT order_item_id::text AS order_item_id,
                        line_total_minor_units::text AS line_total_minor_units
                   FROM order_items
                  WHERE tenant_id = $1 AND order_id = $2::uuid
                  ORDER BY order_item_id ASC`,
                [tenantId, orderId]
              );
              if (items.length < 1) throw new TenantPersistenceError();
              for (const item of items) {
                await tx.query(
                  `INSERT INTO rinovyx_order_financial_item_allocations
                     (allocation_id, tenant_id, order_id, snapshot_id, order_item_id,
                      gross_minor_units, discount_minor_units, net_merchandise_minor_units,
                      currency_code, currency_minor_unit_exponent, calculation_version)
                   VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid,
                           $6::bigint, 0, $6::bigint, $7, $8, 'legacy-subtotal-only-v1')`,
                  [randomUUID(), tenantId, orderId, financialSnapshotId, item.order_item_id,
                   item.line_total_minor_units, order.currency_code, order.currency_minor_unit_exponent]
                );
              }
            }
            await tx.query(
              `INSERT INTO rinovyx_order_financial_snapshots
                 (snapshot_id, tenant_id, order_id, currency_code,
                  currency_minor_unit_exponent, merchandise_subtotal_minor_units,
                  discount_minor_units, tax_minor_units, shipping_minor_units,
                  other_charge_minor_units, payable_total_minor_units, calculation_version)
               VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6::bigint,
                       0, 0, 0, 0, $7::bigint, 'legacy-subtotal-only-v1')`,
              [financialSnapshotId, tenantId, orderId, order.currency_code,
               order.currency_minor_unit_exponent, order.subtotal_minor_units,
               order.total_minor_units]
            );
          }
          if (action === "cancel") {
            if (orderInventoryCapability) {
              const release = await orderInventoryCapability.releaseOrderInventory(tx, principal, orderId);
              if (release === "not_found") return "not_found" as const;
              if (release === "not_cancellable") return "not_transitionable" as const;
            } else {
              const reservations = await tx.query<{ product_id: string; quantity: number }>(
                "SELECT product_id::text AS product_id, quantity FROM rinovyx_order_stock_reservations WHERE tenant_id = $1 AND order_id = $2::uuid AND released_at IS NULL ORDER BY product_id ASC FOR UPDATE",
                [tenantId, orderId]
              );
              for (const reservation of reservations) {
                const products = await tx.query<{
                  stock_quantity: number | null;
                  availability_status: "active" | "out_of_stock" | "inactive";
                  archived_at: Date | string | null;
                }>(
                  "SELECT stock_quantity, availability_status, archived_at FROM products WHERE tenant_id = $1 AND product_id = $2::uuid FOR UPDATE",
                  [tenantId, reservation.product_id]
                );
                const product = products[0];
                if (!product || product.stock_quantity === null) throw new TenantPersistenceError();
                const restoredQuantity = product.stock_quantity + reservation.quantity;
                if (!Number.isSafeInteger(restoredQuantity) || restoredQuantity > 2147483647) throw new TenantPersistenceError();
                const restoredStatus = product.archived_at !== null || product.availability_status === "inactive" ? "inactive" : restoredQuantity > 0 ? "active" : "out_of_stock";
                await tx.query("UPDATE products SET stock_quantity = $1, availability_status = $2, updated_at = now() WHERE tenant_id = $3 AND product_id = $4::uuid",
                  [restoredQuantity, restoredStatus, tenantId, reservation.product_id]);
                await tx.query("INSERT INTO rinovyx_inventory_events (event_id, tenant_id, product_id, actor_user_id, previous_stock_quantity, new_stock_quantity, previous_availability_status, new_availability_status, reason) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, 'order_release')",
                  [randomUUID(), tenantId, reservation.product_id, principal.userId, product.stock_quantity, restoredQuantity, product.availability_status, restoredStatus]);
                await tx.query("UPDATE rinovyx_order_stock_reservations SET released_at = now() WHERE tenant_id = $1 AND order_id = $2::uuid AND product_id = $3::uuid AND released_at IS NULL",
                  [tenantId, orderId, reservation.product_id]);
              }
            }
          }
          if (orderStateTransitionCapability) {
            const result = await orderStateTransitionCapability.transitionOrder(tx, principal, orderId, action);
            if (result !== "updated") return result;
          } else {
            const column = action === "confirm" ? "confirmed_at" : action === "fulfill" ? "fulfilled_at" : "cancelled_at";
            const from = action === "confirm" ? ["draft"] : action === "fulfill" ? ["confirmed"] : ["draft", "confirmed"];
            const rows = await tx.query<{ order_id: string }>(
              `UPDATE orders SET status = $1, ${column} = now(), updated_at = now()
                WHERE tenant_id = $2 AND order_id = $3::uuid AND status = ANY($4::text[])
                RETURNING order_id::text AS order_id`,
              [action === "confirm" ? "confirmed" : action === "fulfill" ? "fulfilled" : "cancelled",
               tenantId, orderId, from]
            );
            if (rows.length !== 1) return "not_transitionable" as const;
          }
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action", outcome: "succeeded", correlationId,
            actorUserId: principal.userId, tenantId, resourceType: "order", resourceId: orderId
          }, tx);
          return "updated" as const;
        }
      }).then(result => {
        if (result === "not_found") response.status(404).json({ error: "order_not_found" });
        else if (result === "empty") response.status(409).json({ error: "order_requires_items" });
        else if (result === "inventory_unavailable") response.status(409).json({ error: "order_product_unavailable" });
        else if (result === "not_draft") response.status(409).json({ error: "order_transition_not_allowed" });
        else if (result === "insufficient_stock") response.status(409).json({ error: "insufficient_stock" });
        else if (result === "financial_scope_ack_required") response.status(409).json({ error: "financial_scope_ack_required" });
        else if (result === "not_transitionable") response.status(409).json({ error: "order_transition_not_allowed" });
        else response.status(200).json({ status: action === "confirm" ? "confirmed" : action === "fulfill" ? "fulfilled" : "cancelled" });
      }).catch(error => fail(response, error));
    };

  router.post("/store/orders/:orderId/confirm", transition("confirm"));
  router.post("/store/orders/:orderId/fulfill", transition("fulfill"));
  router.post("/store/orders/:orderId/cancel", transition("cancel"));
  return router;
}
