import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { getAuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import {
  TenantAuthorizationError,
  TenantPersistenceError
} from "../persistence/tenant-transaction.js";
import { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import { recordSecurityAuditEvent } from "../security/security-audit.js";
import { getCurrencyMetadata } from "../money/iso4217.js";

interface StoreProfileRow {
  readonly id: string;
  readonly name: string;
  readonly business_description: string | null;
  readonly public_business_email: string | null;
  readonly public_business_phone: string | null;
  readonly website_url: string | null;
  readonly timezone: string;
  readonly currency_code: string | null;
  readonly currency_minor_unit_exponent: number | null;
}

interface ProductRow {
  readonly product_id: string;
  readonly name: string;
  readonly category_slug: string;
  readonly category_label_fa: string;
  readonly description: string | null;
  readonly sku: string | null;
  readonly price_minor_units: string;
  readonly archived_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
  readonly images: { readonly imageId: string; readonly mimeType: string }[];
}

const TENANT_ID_MAX_LENGTH = 256;
const FREE_ACTIVE_PRODUCT_LIMIT = 3;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;

function readTenantSelector(request: Request, response: Response): string | null {
  const tenantId = request.query.tenantId;
  if (typeof tenantId !== "string" || tenantId.trim().length === 0 ||
      tenantId.length > TENANT_ID_MAX_LENGTH || CONTROL_CHARACTERS.test(tenantId)) {
    response.status(400).json({ error: "invalid_tenant_selector" });
    return null;
  }
  return tenantId;
}

function readBody(request: Request): Record<string, unknown> | null {
  const body: unknown = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return body as Record<string, unknown>;
}

function handleOperationError(response: Response, error: unknown): void {
  if (error instanceof TenantAuthorizationError) {
    response.status(404).json({ error: "tenant_not_found" });
    return;
  }
  if (error instanceof TenantPersistenceError) {
    response.status(503).json({ error: "tenant_service_unavailable" });
    return;
  }
  response.status(500).json({ error: "internal_error" });
}

function optionalText(value: unknown, maximum: number): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > maximum || CONTROL_CHARACTERS.test(normalized)) {
    return undefined;
  }
  return normalized;
}

function validEmail(value: string): boolean {
  return value.length >= 3 && value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value);
}

function validWebsite(value: string): boolean {
  if (value.length < 8 || value.length > 2048 || /\s/u.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}

function validTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function parseAmountToMinorUnits(value: unknown, exponent: number): bigint | null {
  if (typeof value !== "string" || value.length > 32) return null;
  const match = /^(0|[1-9][0-9]{0,14})(?:\.([0-9]+))?$/u.exec(value);
  if (!match) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > exponent) return null;
  const scale = 10n ** BigInt(exponent);
  const fractionalMinor = fraction.length === 0
    ? 0n
    : BigInt(fraction.padEnd(exponent, "0"));
  const minor = BigInt(match[1]!) * scale + fractionalMinor;
  const maximum = (10n ** 15n * scale) - 1n;
  return minor <= maximum ? minor : null;
}

function formatMinorUnits(value: string, exponent: number): string {
  const minor = BigInt(value);
  if (exponent === 0) return minor.toString();
  const scale = 10n ** BigInt(exponent);
  return `${minor / scale}.${(minor % scale).toString().padStart(exponent, "0")}`;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function serializeProduct(row: ProductRow) {
  return {
    productId: row.product_id,
    name: row.name,
    categorySlug: row.category_slug,
    categoryLabel: row.category_label_fa,
    description: row.description,
    sku: row.sku,
    price: formatMinorUnits(row.price_minor_units, row.currency_minor_unit_exponent),
    currencyCode: row.currency_code,
    archivedAt: row.archived_at === null ? null : toIsoString(row.archived_at),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    images: row.images
  };
}

/**
 * Store profile and Product routes. Mount only behind the authenticated API
 * boundary; tenant membership, permissions and forced RLS are checked per operation.
 * Currency selection uses the ISO-4217 catalogue and is permitted only
 * before the store has products or orders; database triggers enforce immutability
 * after product/order data exists.
 */
export function createRinovyxStoreRouter(pool: Pool): Router {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool is required.");
  }

  const router = Router();
  const tenantPool = createTenantSqlPool(pool);
  const auditSink = new PostgresSecurityAuditSink(pool);

  router.get("/store/profile", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => {
        const rows = await transaction.query<StoreProfileRow>(
          `SELECT id, name, business_description, public_business_email,
                  public_business_phone, website_url, timezone, currency_code,
                  currency_minor_unit_exponent
             FROM tenants WHERE id = $1`,
          [tenantId]
        );
        return rows[0] ?? null;
      }
    }).then(profile => {
      if (!profile) {
        response.status(404).json({ error: "tenant_not_found" });
        return;
      }
      response.status(200).json({
        store: {
          id: profile.id,
          name: profile.name,
          businessDescription: profile.business_description,
          publicBusinessEmail: profile.public_business_email,
          publicBusinessPhone: profile.public_business_phone,
          websiteUrl: profile.website_url,
          timezone: profile.timezone,
          currencyCode: profile.currency_code,
          currencyMinorUnitExponent: profile.currency_minor_unit_exponent
        }
      });
    }).catch(error => handleOperationError(response, error));
  });

  router.patch("/store/profile", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const body = readBody(request);
    if (!body) {
      response.status(400).json({ error: "invalid_store_profile" });
      return;
    }

    const allowed = new Set([
      "name", "businessDescription", "publicBusinessEmail",
      "publicBusinessPhone", "websiteUrl", "timezone", "currencyCode"
    ]);
    const keys = Object.keys(body);
    if (keys.length === 0 || keys.some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_store_profile_fields" });
      return;
    }

    const updates: { column: string; value: string | number | null }[] = [];
    for (const key of keys) {
      const raw = body[key];
      if (key === "name") {
        const value = optionalText(raw, 160);
        if (value === undefined || value === null) {
          response.status(400).json({ error: "invalid_store_name" });
          return;
        }
        updates.push({ column: "name", value });
      } else if (key === "businessDescription") {
        const value = optionalText(raw, 500);
        if (value === undefined) {
          response.status(400).json({ error: "invalid_business_description" });
          return;
        }
        updates.push({ column: "business_description", value });
      } else if (key === "publicBusinessEmail") {
        const value = optionalText(raw, 254);
        if (value === undefined || (value !== null && !validEmail(value))) {
          response.status(400).json({ error: "invalid_public_business_email" });
          return;
        }
        updates.push({ column: "public_business_email", value });
      } else if (key === "publicBusinessPhone") {
        const value = optionalText(raw, 32);
        if (value === undefined) {
          response.status(400).json({ error: "invalid_public_business_phone" });
          return;
        }
        updates.push({ column: "public_business_phone", value });
      } else if (key === "websiteUrl") {
        const value = optionalText(raw, 2048);
        if (value === undefined || (value !== null && !validWebsite(value))) {
          response.status(400).json({ error: "invalid_website_url" });
          return;
        }
        updates.push({ column: "website_url", value });
      } else if (key === "timezone") {
        const value = optionalText(raw, 128);
        if (value === undefined || value === null || !validTimezone(value)) {
          response.status(400).json({ error: "invalid_store_timezone" });
          return;
        }
        updates.push({ column: "timezone", value });
      } else if (key === "currencyCode") {
        const value = optionalText(raw, 3);
        if (value === undefined || value === null) {
          response.status(400).json({ error: "invalid_store_currency" });
          return;
        }
        try {
          const currency = getCurrencyMetadata(value.toUpperCase());
          updates.push({ column: "currency_code", value: currency.code });
          updates.push({ column: "currency_minor_unit_exponent", value: currency.minorUnitExponent });
        } catch {
          response.status(400).json({ error: "invalid_store_currency" });
          return;
        }
      }
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "tenant.settings.manage",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const assignments = updates.map((item, index) => `${item.column} = $${index + 1}`);
        const values: unknown[] = updates.map(item => item.value);
        values.push(tenantId);
        const rows = await transaction.query<{ id: string }>(
          `UPDATE tenants SET ${assignments.join(", ")}
            WHERE id = $${values.length} RETURNING id`,
          values
        );
        if (rows.length !== 1) return false;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "tenant.settings"
        }, transaction);
        return true;
      }
    }).then(updated => {
      if (!updated) response.status(404).json({ error: "tenant_not_found" });
      else response.status(200).json({ status: "updated" });
    }).catch(error => handleOperationError(response, error));
  });

  router.get("/store/product-categories", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) { response.status(401).json({ error: "unauthorized" }); return; }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    void runAuthorizedTenantOperation({
      pool: tenantPool, principal, tenantId, resourceTenantId: tenantId,
      permission: "product.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: transaction => transaction.query<{
        slug: string; label_fa: string; listing_type: string; parent_slug: string | null;
      }>(
        `SELECT slug, label_fa, listing_type, parent_slug
           FROM rinovyx_product_categories
          WHERE is_active = true
          ORDER BY sort_order ASC, slug ASC`
      )
    }).then(categories => response.status(200).json({ categories: categories.map(category => ({
      slug: category.slug, label: category.label_fa,
      listingType: category.listing_type, parentSlug: category.parent_slug
    })) })).catch(error => handleOperationError(response, error));
  });

  router.get("/store/products", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const includeArchived = request.query.includeArchived === "true";
    if (request.query.includeArchived !== undefined &&
        request.query.includeArchived !== "true" &&
        request.query.includeArchived !== "false") {
      response.status(400).json({ error: "invalid_include_archived" });
      return;
    }

    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "product.read",
      audit: { sink: auditSink, correlationId: randomUUID() },
      execute: async transaction => transaction.query<ProductRow>(
        `SELECT p.product_id::text AS product_id, p.name, p.category_slug, c.label_fa AS category_label_fa, p.description, p.sku,
                p.price_minor_units::text AS price_minor_units, p.archived_at,
                p.created_at, p.updated_at, t.currency_code,
                t.currency_minor_unit_exponent,
                COALESCE((
                  SELECT jsonb_agg(jsonb_build_object('imageId', image.image_id::text,
                                                     'mimeType', image.detected_mime)
                                  ORDER BY image.created_at, image.image_id)
                    FROM rinovyx_product_images image
                   WHERE image.tenant_id = p.tenant_id
                     AND image.product_id = p.product_id
                     AND image.scan_status = 'clean'
                     AND image.archived_at IS NULL
                ), '[]'::jsonb) AS images
           FROM products p
           JOIN tenants t ON t.id = p.tenant_id
           JOIN rinovyx_product_categories c ON c.slug = p.category_slug
          WHERE p.tenant_id = $1
            AND ($2::boolean OR p.archived_at IS NULL)
          ORDER BY p.created_at DESC, p.product_id DESC
          LIMIT 100`,
        [tenantId, includeArchived]
      )
    }).then(products => {
      response.status(200).json({ products: products.map(serializeProduct) });
    }).catch(error => handleOperationError(response, error));
  });

  router.post("/store/products", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const body = readBody(request);
    if (!body || Object.keys(body).some(key =>
      !["name", "description", "sku", "price", "categorySlug"].includes(key))) {
      response.status(400).json({ error: "invalid_product" });
      return;
    }
    const name = optionalText(body.name, 160);
    const description = body.description === undefined ? null : optionalText(body.description, 2000);
    const sku = body.sku === undefined ? null : optionalText(body.sku, 64);
    const categorySlug = body.categorySlug === undefined ? "other" : optionalText(body.categorySlug, 64);
    if (typeof body.price !== "string" || !/^(0|[1-9][0-9]{0,14})(?:\.[0-9]{1,3})?$/u.test(body.price) ||
        name === undefined || name === null ||
        categorySlug === undefined || categorySlug === null || description === undefined || sku === undefined) {
      response.status(400).json({ error: "invalid_product_fields" });
      return;
    }

    const productId = randomUUID();
    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "product.create",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        const stores = await transaction.query<{
          currency_code: string | null;
          currency_minor_unit_exponent: number | null;
        }>(
          "SELECT currency_code, currency_minor_unit_exponent FROM tenants WHERE id = $1 FOR UPDATE",
          [tenantId]
        );
        const store = stores[0];
        if (!store) return { outcome: "not_found" as const };
        if (!store.currency_code || store.currency_minor_unit_exponent === null) {
          return { outcome: "currency_required" as const };
        }
        const categoryRows = await transaction.query<{ slug: string }>(
          "SELECT slug FROM rinovyx_product_categories WHERE slug = $1 AND is_active = true",
          [categorySlug]
        );
        if (categoryRows.length !== 1) return { outcome: "invalid_category" as const };
        const activeProducts = await transaction.query<{ active_count: string }>(
          "SELECT count(*)::text AS active_count FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
          [tenantId]
        );
        const activeCount = Number(activeProducts[0]?.active_count ?? "0");
        if (activeCount >= FREE_ACTIVE_PRODUCT_LIMIT) {
          return { outcome: "capacity_reached" as const, activeCount };
        }
        const priceMinor = parseAmountToMinorUnits(body.price, store.currency_minor_unit_exponent);
        if (priceMinor === null) return { outcome: "invalid_price" as const };
        await transaction.query(
          `INSERT INTO products
             (product_id, tenant_id, name, description, sku, price_minor_units, category_slug)
           VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)`,
          [productId, tenantId, name, description, sku, priceMinor.toString(), categorySlug]
        );
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "product",
          resourceId: productId
        }, transaction);
        return { outcome: "created" as const };
      }
    }).then(result => {
      if (result.outcome === "not_found") response.status(404).json({ error: "tenant_not_found" });
      else if (result.outcome === "currency_required") response.status(409).json({ error: "store_currency_required" });
      else if (result.outcome === "invalid_price") response.status(400).json({ error: "invalid_product_price" });
      else if (result.outcome === "invalid_category") response.status(400).json({ error: "invalid_product_category" });
      else if (result.outcome === "capacity_reached") response.status(409).json({
        error: "product_capacity_reached", limit: FREE_ACTIVE_PRODUCT_LIMIT, activeCount: result.activeCount
      });
      else response.status(201).json({ productId });
    }).catch(error => handleOperationError(response, error));
  });

  router.patch("/store/products/:productId", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const productId = request.params.productId;
    if (typeof productId !== "string" || !UUID_PATTERN.test(productId)) {
      response.status(400).json({ error: "invalid_product_id" });
      return;
    }
    const body = readBody(request);
    if (!body) {
      response.status(400).json({ error: "invalid_product" });
      return;
    }
    const allowed = new Set(["name", "description", "sku", "price", "categorySlug"]);
    const keys = Object.keys(body);
    if (keys.length === 0 || keys.some(key => !allowed.has(key))) {
      response.status(400).json({ error: "invalid_product_fields" });
      return;
    }

    const assignments: string[] = [];
    const values: unknown[] = [];
    const pushUpdate = (column: string, value: unknown) => {
      values.push(value);
      assignments.push(`${column} = $${values.length}`);
    };
    if (Object.hasOwn(body, "name")) {
      const value = optionalText(body.name, 160);
      if (value === undefined || value === null) {
        response.status(400).json({ error: "invalid_product_name" });
        return;
      }
      pushUpdate("name", value);
    }
    if (Object.hasOwn(body, "description")) {
      const value = optionalText(body.description, 2000);
      if (value === undefined) {
        response.status(400).json({ error: "invalid_product_description" });
        return;
      }
      pushUpdate("description", value);
    }
    if (Object.hasOwn(body, "categorySlug")) {
      const value = optionalText(body.categorySlug, 64);
      if (value === undefined || value === null) {
        response.status(400).json({ error: "invalid_product_category" });
        return;
      }
      pushUpdate("category_slug", value);
    }

    if (Object.hasOwn(body, "sku")) {
      const value = optionalText(body.sku, 64);
      if (value === undefined) {
        response.status(400).json({ error: "invalid_product_sku" });
        return;
      }
      pushUpdate("sku", value);
    }

    if (Object.hasOwn(body, "price") && (typeof body.price !== "string" ||
        !/^(0|[1-9][0-9]{0,14})(?:\.[0-9]{1,3})?$/u.test(body.price))) {
      response.status(400).json({ error: "invalid_product_price" });
      return;
    }

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "product.update",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        if (Object.hasOwn(body, "categorySlug")) {
          const categories = await transaction.query<{ slug: string }>(
            "SELECT slug FROM rinovyx_product_categories WHERE slug = $1 AND is_active = true",
            [body.categorySlug]
          );
          if (categories.length !== 1) return "invalid_category" as const;
        }
        if (Object.hasOwn(body, "price")) {
          const stores = await transaction.query<{
            currency_minor_unit_exponent: number | null;
          }>(
            "SELECT currency_minor_unit_exponent FROM tenants WHERE id = $1",
            [tenantId]
          );
          const exponent = stores[0]?.currency_minor_unit_exponent;
          if (exponent === null || exponent === undefined) return "currency_required" as const;
          const priceMinor = parseAmountToMinorUnits(body.price, exponent);
          if (priceMinor === null) return "invalid_price" as const;
          pushUpdate("price_minor_units", priceMinor.toString());
        }
        values.push(new Date());
        assignments.push(`updated_at = $${values.length}`);
        values.push(tenantId, productId);
        const rows = await transaction.query<{ product_id: string }>(
          `UPDATE products SET ${assignments.join(", ")}
            WHERE tenant_id = $${values.length - 1}
              AND product_id = $${values.length}::uuid
          RETURNING product_id::text AS product_id`,
          values
        );
        if (rows.length !== 1) return "not_found" as const;
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "product",
          resourceId: productId
        }, transaction);
        return "updated" as const;
      }
    }).then(result => {
      if (result === "invalid_category") { response.status(400).json({ error: "invalid_product_category" }); return; }
      if (result === "not_found") response.status(404).json({ error: "product_not_found" });
      else if (result === "currency_required") response.status(409).json({ error: "store_currency_required" });
      else if (result === "invalid_price") response.status(400).json({ error: "invalid_product_price" });
      else response.status(200).json({ status: "updated" });
    }).catch(error => handleOperationError(response, error));
  });

  router.patch("/store/products/:productId/archive", (request: Request, response: Response): void => {
    const principal = getAuthenticatedPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const tenantId = readTenantSelector(request, response);
    if (!tenantId) return;
    const productId = request.params.productId;
    if (typeof productId !== "string" || !UUID_PATTERN.test(productId)) {
      response.status(400).json({ error: "invalid_product_id" });
      return;
    }
    const body = readBody(request);
    if (!body || typeof body.archived !== "boolean" || Object.keys(body).length !== 1) {
      response.status(400).json({ error: "invalid_archive_state" });
      return;
    }
    const archived = body.archived;

    const correlationId = randomUUID();
    void runAuthorizedTenantOperation({
      pool: tenantPool,
      principal,
      tenantId,
      resourceTenantId: tenantId,
      permission: "product.update",
      audit: { sink: auditSink, correlationId },
      execute: async transaction => {
        // Serialize create/restore/archive decisions on the tenant row.
        const tenantRows = await transaction.query<{ id: string }>(
          "SELECT id FROM tenants WHERE id = $1 FOR UPDATE", [tenantId]
        );
        if (tenantRows.length !== 1) return { outcome: "not_found" as const };
        const currentProducts = await transaction.query<{ archived_at: Date | string | null }>(
          "SELECT archived_at FROM products WHERE tenant_id = $1 AND product_id = $2::uuid FOR UPDATE",
          [tenantId, productId]
        );
        if (currentProducts.length !== 1) return { outcome: "not_found" as const };
        if (!archived && currentProducts[0]!.archived_at !== null) {
          const activeProducts = await transaction.query<{ active_count: string }>(
            "SELECT count(*)::text AS active_count FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
            [tenantId]
          );
          const activeCount = Number(activeProducts[0]?.active_count ?? "0");
          if (activeCount >= FREE_ACTIVE_PRODUCT_LIMIT) {
            return { outcome: "capacity_reached" as const, activeCount };
          }
        }
        const rows = await transaction.query<{ product_id: string }>(
          `UPDATE products
              SET archived_at = CASE WHEN $1::boolean THEN COALESCE(archived_at, now())
                                     ELSE NULL END,
                  updated_at = now()
            WHERE tenant_id = $2 AND product_id = $3::uuid
          RETURNING product_id::text AS product_id`,
          [archived, tenantId, productId]
        );
        if (rows.length !== 1) return { outcome: "not_found" as const };
        await recordSecurityAuditEvent(auditSink, {
          type: "privileged.action",
          outcome: "succeeded",
          correlationId,
          actorUserId: principal.userId,
          tenantId,
          resourceType: "product",
          resourceId: productId
        }, transaction);
        return { outcome: "updated" as const };
      }
    }).then(result => {
      if (result.outcome === "not_found") response.status(404).json({ error: "product_not_found" });
      else if (result.outcome === "capacity_reached") response.status(409).json({
        error: "product_capacity_reached", limit: FREE_ACTIVE_PRODUCT_LIMIT, activeCount: result.activeCount
      });
      else response.status(200).json({ status: archived ? "archived" : "restored" });
    }).catch(error => handleOperationError(response, error));
  });

  return router;
}
