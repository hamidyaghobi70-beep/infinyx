import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { TenantAuthorizationError, TenantPersistenceError } from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";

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
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
  readonly subtotal_minor_units: string;
  readonly notes: string | null;
  readonly confirmed_at: Date | string | null;
  readonly fulfilled_at: Date | string | null;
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
    orderId: row.order_id, customerId: row.customer_id, status: row.status,
    currencyCode: row.currency_code,
    currencyMinorUnitExponent: row.currency_minor_unit_exponent,
    subtotal: formatMinor(row.subtotal_minor_units, row.currency_minor_unit_exponent),
    total: formatMinor(row.subtotal_minor_units, row.currency_minor_unit_exponent),
    notes: row.notes, confirmedAt: iso(row.confirmed_at),
    fulfilledAt: iso(row.fulfilled_at), cancelledAt: iso(row.cancelled_at),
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
  if (error instanceof TenantAuthorizationError) response.status(404).json({ error: "tenant_not_found" });
  else if (error instanceof TenantPersistenceError) response.status(503).json({ error: "tenant_service_unavailable" });
  else response.status(500).json({ error: "internal_error" });
}
function maxMinor(exponent: number): bigint {
  return (10n ** BigInt(MAX_MINOR_DIGITS) * (10n ** BigInt(exponent))) - 1n;
}

/** Tenant-scoped Order API. Draft-only edits; confirmation freezes item snapshots and totals. */
export function createRinovyxOrderRouter(pool: Pool): Router {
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
        const orders = await tx.query<OrderRow>(
          `SELECT order_id::text AS order_id, customer_id::text AS customer_id, status,
                  currency_code, currency_minor_unit_exponent, subtotal_minor_units::text,
                  notes, confirmed_at, fulfilled_at, cancelled_at, created_at, updated_at
             FROM orders WHERE tenant_id = $1 AND order_id = $2::uuid`,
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
      execute: tx => tx.query<OrderRow>(
        `SELECT order_id::text AS order_id, customer_id::text AS customer_id, status,
                currency_code, currency_minor_unit_exponent, subtotal_minor_units::text,
                notes, confirmed_at, fulfilled_at, cancelled_at, created_at, updated_at
           FROM orders WHERE tenant_id = $1 AND ($2::text IS NULL OR status = $2)
          ORDER BY created_at DESC, order_id DESC LIMIT 100`,
        [tenantId, status ?? null]
      )
    }).then(rows => response.status(200).json({ orders: rows.map(serialize) }))
      .catch(error => fail(response, error));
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
              currency_minor_unit_exponent, subtotal_minor_units, total_minor_units, notes)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'draft', $5, $6, $7, $7, $8)`,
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
          if (action === "confirm") {
            const count = await tx.query<{ count: string }>(
              "SELECT count(*)::text AS count FROM order_items WHERE tenant_id = $1 AND order_id = $2::uuid",
              [tenantId, orderId]
            );
            if (Number(count[0]?.count ?? "0") < 1) return "empty" as const;
          }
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
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action", outcome: "succeeded", correlationId,
            actorUserId: principal.userId, tenantId, resourceType: "order", resourceId: orderId
          }, tx);
          return "updated" as const;
        }
      }).then(result => {
        if (result === "empty") response.status(409).json({ error: "order_requires_items" });
        else if (result === "not_transitionable") response.status(409).json({ error: "order_transition_not_allowed" });
        else response.status(200).json({ status: action === "confirm" ? "confirmed" : action === "fulfill" ? "fulfilled" : "cancelled" });
      }).catch(error => fail(response, error));
    };


  router.post("/store/orders/:orderId/seller-direct-balance/received", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = tenantIdFrom(request, response);
    if (!tenantId) return;
    const orderId = request.params.orderId;
    if (typeof orderId !== "string" || !UUID.test(orderId)) {
      response.status(400).json({ error: "invalid_order_id" }); return;
    }
    const body = objectBody(request);
    const idempotencyKey = body?.idempotencyKey;
    if (!body || Object.keys(body).length !== 1 || typeof idempotencyKey !== "string" ||
        !/^[A-Za-z0-9._:-]{8,160}$/u.test(idempotencyKey)) {
      response.status(400).json({ error: "invalid_idempotency_key" }); return;
    }
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "order.update", audit: { sink: auditSink, correlationId },
      execute: async tx => {
        const rows = await tx.query<{ result: { kind: string; evidenceStatus?: string } }>(
          "SELECT public.record_rinovyx_seller_direct_balance_received($1, $2::uuid, $3::uuid, $4) AS result",
          [tenantId, orderId, principal.userId, idempotencyKey]
        );
        const result = rows[0]?.result ?? { kind: "not_found" };
        if (result.kind === "recorded") {
          await recordSecurityAuditEvent(auditSink, {
            type: "privileged.action", outcome: "succeeded", correlationId,
            actorUserId: principal.userId, tenantId,
            resourceType: "seller_direct_balance_receipt", resourceId: orderId
          }, tx);
        }
        return result;
      }
    }).then(result => {
      if (result.kind === "not_found") response.status(404).json({ error: "order_finance_snapshot_not_found" });
      else if (result.kind === "not_fulfilled") response.status(409).json({ error: "order_not_fulfilled" });
      else if (result.kind === "not_authorized") response.status(403).json({ error: "seller_receipt_report_not_authorized" });
      else response.status(200).json({
        recorded: true,
        idempotent: result.kind === "already_reported",
        evidenceStatus: "seller_reported"
      });
    }).catch(error => fail(response, error));
  });

  router.post("/store/orders/:orderId/confirm", transition("confirm"));
  router.post("/store/orders/:orderId/fulfill", transition("fulfill"));
  router.post("/store/orders/:orderId/cancel", transition("cancel"));
  return router;
}
