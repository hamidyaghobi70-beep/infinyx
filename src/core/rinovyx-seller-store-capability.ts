import { randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import { isRinovyxProductCategoryCode } from "./rinovyx-product-categories.js";
import { isValidRinovyxStorefrontSlug } from "./rinovyx-storefront-host.js";
import {
  getTenantTransactionContext,
  TenantPersistenceError,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export interface RinovyxSellerStoreProfile {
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

export interface RinovyxSellerProductRecord {
  readonly product_id: string;
  readonly name: string;
  readonly description: string | null;
  readonly sku: string | null;
  readonly category_code: string | null;
  readonly price_minor_units: string;
  readonly stock_quantity: number | null;
  readonly availability_status: "active" | "out_of_stock" | "inactive";
  readonly archived_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
}

export type RinovyxSellerProductCreationContext =
  | { readonly outcome: "capacity_reached"; readonly active_product_count: number }
  | {
      readonly outcome: "ready";
      readonly currency_code: string | null;
      readonly currency_minor_unit_exponent: number | null;
      readonly active_product_count: number;
    };

export interface RinovyxSellerProductCreate {
  readonly name: string;
  readonly description: string | null;
  readonly sku: string | null;
  readonly categoryCode: string | null;
  readonly priceMinorUnits: string;
  readonly stockQuantity: number | null;
}

export type RinovyxInventoryAvailability = "active" | "out_of_stock" | "inactive";

export interface RinovyxSellerInventoryRecord {
  readonly stock_quantity: number | null;
  readonly availability_status: RinovyxInventoryAvailability;
  readonly archived_at: Date | string | null;
}

export interface RinovyxSellerInventoryUpdate {
  readonly stockQuantity?: number | null;
  readonly availabilityStatus?: RinovyxInventoryAvailability;
}

export type RinovyxSellerInventoryUpdateResult =
  | "not_found"
  | "archived"
  | "active_reservations"
  | { readonly kind: "updated"; readonly inventory: Pick<RinovyxSellerInventoryRecord, "stock_quantity" | "availability_status"> };

export type RinovyxSellerProductUpdateField =
  | "name"
  | "description"
  | "sku"
  | "categoryCode"
  | "priceMinorUnits";

export interface RinovyxSellerProductUpdate {
  readonly field: RinovyxSellerProductUpdateField;
  readonly value: string | null;
}

export type RinovyxSellerStoreProfileUpdateField =
  | "name"
  | "businessDescription"
  | "publicBusinessEmail"
  | "publicBusinessPhone"
  | "websiteUrl"
  | "timezone"
  | "currencyCode"
  | "currencyMinorUnitExponent";

export interface RinovyxSellerStoreProfileUpdate {
  readonly field: RinovyxSellerStoreProfileUpdateField;
  readonly value: string | number | null;
}

export interface RinovyxStorefrontRecord {
  readonly storefront_slug: string | null;
  readonly storefront_status: "draft" | "published" | "suspended";
  readonly storefront_published_at: Date | string | null;
}

export type RinovyxStorefrontPublishResult =
  | "not_found"
  | "slug_required"
  | "already_published"
  | "not_publishable"
  | "currency_required"
  | "policy_acceptance_required"
  | "products_required"
  | "product_categories_required"
  | { readonly outcome: "published"; readonly slug: string };

export interface RinovyxSellerStoreCapabilityPort {
  /**
   * Read the profile for the tenant bound to the live, authorized transaction.
   * Tenant identity is derived from the opaque transaction capability, never
   * from a request selector or caller-provided tenant ID.
   */
  readProfile(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal
  ): Promise<RinovyxSellerStoreProfile | null>;
  /** Update the tenant profile using only an explicit allow-list of fields. */
  updateProfile(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    updates: readonly RinovyxSellerStoreProfileUpdate[]
  ): Promise<boolean>;
  /**
   * Read the bounded seller catalogue through the same live authorized tenant
   * transaction. The request's tenant selector is never accepted by this port.
   */
  readStorefront(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal
  ): Promise<RinovyxStorefrontRecord | null>;
  configureStorefront(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    slug: string
  ): Promise<"not_found" | "not_editable" | "updated">;
  publishStorefront(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal
  ): Promise<RinovyxStorefrontPublishResult>;
  unpublishStorefront(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal
  ): Promise<{ readonly updated: boolean; readonly slug: string | null }>;
  readProducts(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    includeArchived: boolean
  ): Promise<readonly RinovyxSellerProductRecord[]>;
  /** Read currency and active-product capacity under the tenant serialization lock. */
  readProductCreationContext(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    activeProductLimit: number
  ): Promise<RinovyxSellerProductCreationContext | null>;
  readProductCurrencyExponent(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal
  ): Promise<number | null>;
  readInventory(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    productId: string
  ): Promise<RinovyxSellerInventoryRecord | null>;
  updateInventory(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    productId: string,
    update: RinovyxSellerInventoryUpdate
  ): Promise<RinovyxSellerInventoryUpdateResult>;
  /**
   * Persist a seller-created product and its initial inventory evidence using
   * the caller's already-authorized tenant transaction.
   */
  createProduct(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    productId: string,
    product: RinovyxSellerProductCreate,
    activeProductLimit: number
  ): Promise<"capacity_reached" | "created">;
  /**
   * Archive or restore a product inside the already-authorized tenant
   * transaction. Capacity and serialization policy are enforced in Core.
   */
  archiveProduct(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    productId: string,
    archived: boolean,
    activeProductLimit: number
  ): Promise<"not_found" | "capacity_reached" | "updated">;
  /**
   * Update only explicitly supported product fields inside the caller's
   * already-authorized tenant transaction.
   */
  updateProduct(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    productId: string,
    updates: readonly RinovyxSellerProductUpdate[]
  ): Promise<boolean>;
}

export class RinovyxSellerStoreCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX seller-store capability is not running.");
    this.name = "RinovyxSellerStoreCapabilityUnavailableError";
  }
}

/**
 * First request-path capability owned by the Core lifecycle.
 *
 * The route remains responsible for authenticated-principal extraction and
 * tenant.read authorization. This port accepts only the live transaction
 * capability produced by that existing authorization boundary.
 */
export function createRinovyxSellerStoreCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxSellerStoreCapabilityPort;
} {
  let active = false;

  const port: RinovyxSellerStoreCapabilityPort = Object.freeze({
    async readProfile(transaction: TenantTransaction, principal: AuthenticatedPrincipal) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      const rows = await transaction.query<RinovyxSellerStoreProfile>(
        `SELECT id, name, business_description, public_business_email,
                public_business_phone, website_url, timezone, currency_code,
                currency_minor_unit_exponent
           FROM tenants WHERE id = $1`,
        [context.tenantId]
      );
      return rows[0] ?? null;
    },
    async updateProfile(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      updates: readonly RinovyxSellerStoreProfileUpdate[]
    ) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (!Array.isArray(updates) || updates.length === 0 || updates.length > 8) {
        throw new TypeError("At least one supported store profile update is required.");
      }
      const columns: Record<RinovyxSellerStoreProfileUpdateField, string> = {
        name: "name",
        businessDescription: "business_description",
        publicBusinessEmail: "public_business_email",
        publicBusinessPhone: "public_business_phone",
        websiteUrl: "website_url",
        timezone: "timezone",
        currencyCode: "currency_code",
        currencyMinorUnitExponent: "currency_minor_unit_exponent"
      };
      const maximums: Partial<Record<RinovyxSellerStoreProfileUpdateField, number>> = {
        name: 160, businessDescription: 500, publicBusinessEmail: 254,
        publicBusinessPhone: 32, websiteUrl: 2048, timezone: 128, currencyCode: 3
      };
      const seen = new Set<RinovyxSellerStoreProfileUpdateField>();
      const assignments: string[] = [];
      const values: unknown[] = [];
      for (const update of updates) {
        if (!update || typeof update !== "object") {
          throw new TypeError("Store profile update contains an unsupported or duplicate field.");
        }
        const field = update.field as RinovyxSellerStoreProfileUpdateField;
        if (!Object.hasOwn(columns, field) || seen.has(field)) {
          throw new TypeError("Store profile update contains an unsupported or duplicate field.");
        }
        if (field === "currencyMinorUnitExponent") {
          if (typeof update.value !== "number" || !Number.isInteger(update.value) ||
              update.value < 0 || update.value > 3) {
            throw new TypeError("Store currency exponent is invalid.");
          }
        } else {
          const maximum = maximums[field]!;
          if (update.value !== null &&
              (typeof update.value !== "string" || update.value.length > maximum)) {
            throw new TypeError("Store profile field value is invalid.");
          }
          if (field === "name" &&
              (typeof update.value !== "string" || update.value.trim().length === 0)) {
            throw new TypeError("Store name is invalid.");
          }
        }
        seen.add(field);
        values.push(update.value);
        assignments.push(columns[field] + " = $" + values.length);
      }
      if (seen.has("currencyCode") !== seen.has("currencyMinorUnitExponent")) {
        throw new TypeError("Store currency code and precision must be updated together.");
      }
      values.push(context.tenantId);
      const rows = await transaction.query<{ id: string }>(
        `UPDATE tenants SET ${assignments.join(", ")}
          WHERE id = $${values.length}
          RETURNING id`,
        values
      );
      return rows.length === 1;
    },
    async readStorefront(transaction: TenantTransaction, principal: AuthenticatedPrincipal) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      const rows = await transaction.query<RinovyxStorefrontRecord>(
        "SELECT storefront_slug, storefront_status, storefront_published_at FROM tenants WHERE id = $1",
        [context.tenantId]
      );
      return rows[0] ?? null;
    },
    async configureStorefront(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      slug: string
    ) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (!isValidRinovyxStorefrontSlug(slug)) throw new TypeError("Storefront slug is invalid.");
      const rows = await transaction.query<{ storefront_status: string }>(
        "SELECT storefront_status FROM tenants WHERE id = $1 FOR UPDATE", [context.tenantId]
      );
      if (!rows[0]) return "not_found" as const;
      if (rows[0].storefront_status !== "draft") return "not_editable" as const;
      const updated = await transaction.query<{ storefront_slug: string }>(
        "UPDATE tenants SET storefront_slug = $1 WHERE id = $2 AND storefront_status = 'draft' RETURNING storefront_slug",
        [slug, context.tenantId]
      );
      return updated.length === 1 ? "updated" as const : "not_editable" as const;
    },
    async publishStorefront(transaction: TenantTransaction, principal: AuthenticatedPrincipal) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      const stores = await transaction.query<{
        storefront_slug: string | null;
        storefront_status: string;
        currency_code: string | null;
      }>(
        "SELECT storefront_slug, storefront_status, currency_code FROM tenants WHERE id = $1 FOR UPDATE",
        [context.tenantId]
      );
      const store = stores[0];
      if (!store) return "not_found" as const;
      if (!store.storefront_slug || !isValidRinovyxStorefrontSlug(store.storefront_slug)) {
        return "slug_required" as const;
      }
      if (store.storefront_status === "published") return "already_published" as const;
      if (store.storefront_status !== "draft") return "not_publishable" as const;
      if (!store.currency_code) return "currency_required" as const;
      const acceptances = await transaction.query<{ policy_version: string }>(
        "SELECT policy_version FROM rinovyx_store_commission_policy_acceptances WHERE tenant_id = $1 AND policy_version = $2",
        [context.tenantId, "pilot-2026-12-v3"]
      );
      if (acceptances.length !== 1) return "policy_acceptance_required" as const;
      const products = await transaction.query<{
        active_count: number | string;
        unclassified_count: number | string;
      }>(
        `SELECT count(*) AS active_count,
                count(*) FILTER (WHERE category_code IS NULL) AS unclassified_count
           FROM products WHERE tenant_id = $1 AND archived_at IS NULL`,
        [context.tenantId]
      );
      const activeCount = Number(products[0]?.active_count ?? 0);
      const unclassifiedCount = Number(products[0]?.unclassified_count ?? 0);
      if (!Number.isSafeInteger(activeCount) || activeCount < 0 ||
          !Number.isSafeInteger(unclassifiedCount) || unclassifiedCount < 0 ||
          unclassifiedCount > activeCount) {
        throw new TenantPersistenceError();
      }
      if (activeCount < 1) return "products_required" as const;
      if (unclassifiedCount > 0) return "product_categories_required" as const;
      await transaction.query(
        "UPDATE tenants SET storefront_status = 'published', storefront_published_at = now() WHERE id = $1",
        [context.tenantId]
      );
      return { outcome: "published" as const, slug: store.storefront_slug };
    },
    async unpublishStorefront(transaction: TenantTransaction, principal: AuthenticatedPrincipal) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      const rows = await transaction.query<{ storefront_slug: string | null }>(
        "UPDATE tenants SET storefront_status = 'draft', storefront_published_at = NULL WHERE id = $1 AND storefront_status = 'published' RETURNING storefront_slug",
        [context.tenantId]
      );
      return { updated: rows.length === 1, slug: rows[0]?.storefront_slug ?? null };
    },
    async readProducts(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      includeArchived: boolean
    ) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      if (typeof includeArchived !== "boolean") {
        throw new TypeError("includeArchived must be a boolean.");
      }
      const context = getTenantTransactionContext(transaction, principal);
      return transaction.query<RinovyxSellerProductRecord>(
        `SELECT p.product_id::text AS product_id, p.name, p.description, p.sku, p.category_code,
                p.price_minor_units::text AS price_minor_units, p.stock_quantity, p.availability_status,
                p.archived_at, p.created_at, p.updated_at, t.currency_code,
                t.currency_minor_unit_exponent
           FROM products p
           JOIN tenants t ON t.id = p.tenant_id
          WHERE p.tenant_id = $1
            AND ($2::boolean OR p.archived_at IS NULL)
          ORDER BY p.created_at DESC, p.product_id DESC
          LIMIT 100`,
        [context.tenantId, includeArchived]
      );
    },
    async readProductCurrencyExponent(transaction: TenantTransaction, principal: AuthenticatedPrincipal) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      const rows = await transaction.query<{ currency_minor_unit_exponent: number | null }>(
        "SELECT currency_minor_unit_exponent FROM tenants WHERE id = $1 FOR UPDATE",
        [context.tenantId]
      );
      const exponent = rows[0]?.currency_minor_unit_exponent ?? null;
      if (exponent !== null && (!Number.isInteger(exponent) || exponent < 0 || exponent > 3)) {
        throw new TenantPersistenceError();
      }
      return exponent;
    },
    async readInventory(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      productId: string
    ) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(productId)) {
        throw new TypeError("productId must be a UUID.");
      }
      const rows = await transaction.query<RinovyxSellerInventoryRecord>(
        `SELECT stock_quantity, availability_status, archived_at
           FROM products WHERE tenant_id = $1 AND product_id = $2::uuid`,
        [context.tenantId, productId]
      );
      return rows[0] ?? null;
    },
    async updateInventory(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      productId: string,
      update: RinovyxSellerInventoryUpdate
    ) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(productId)) {
        throw new TypeError("productId must be a UUID.");
      }
      if (!update || typeof update !== "object" || Array.isArray(update)) {
        throw new TypeError("Inventory update is invalid.");
      }
      const keys = Object.keys(update);
      if (keys.length === 0 || keys.some(key => key !== "stockQuantity" && key !== "availabilityStatus")) {
        throw new TypeError("Inventory update contains unsupported fields.");
      }
      if (Object.hasOwn(update, "stockQuantity") &&
          (update.stockQuantity === undefined ||
           (update.stockQuantity !== null &&
            (!Number.isSafeInteger(update.stockQuantity) || update.stockQuantity < 0 || update.stockQuantity > 2147483647)))) {
        throw new TypeError("Inventory stock quantity is invalid.");
      }
      if (Object.hasOwn(update, "availabilityStatus") && update.availabilityStatus === undefined) {
        throw new TypeError("Inventory availability status is invalid.");
      }
      const requestedStatus = update.availabilityStatus;
      if (requestedStatus !== undefined &&
          requestedStatus !== "active" && requestedStatus !== "out_of_stock" && requestedStatus !== "inactive") {
        throw new TypeError("Inventory availability status is invalid.");
      }
      if (requestedStatus === "out_of_stock" && update.stockQuantity !== 0) {
        throw new TypeError("Out-of-stock status requires zero quantity.");
      }
      const current = await transaction.query<RinovyxSellerInventoryRecord>(
        `SELECT stock_quantity, availability_status, archived_at
           FROM products WHERE tenant_id = $1 AND product_id = $2::uuid FOR UPDATE`,
        [context.tenantId, productId]
      );
      const before = current[0];
      if (!before) return "not_found" as const;
      if (Object.hasOwn(update, "stockQuantity") && update.stockQuantity === null) {
        const reservations = await transaction.query<{ has_active_reservations: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM rinovyx_order_stock_reservations
              WHERE tenant_id = $1 AND product_id = $2::uuid AND released_at IS NULL
           ) AS has_active_reservations`,
          [context.tenantId, productId]
        );
        if (reservations[0]?.has_active_reservations === true) return "active_reservations" as const;
      }
      const stock = Object.hasOwn(update, "stockQuantity") ? update.stockQuantity! : before.stock_quantity;
      let status: RinovyxInventoryAvailability = requestedStatus ?? before.availability_status;
      if (stock === 0 && status !== "inactive") status = "out_of_stock";
      else if (status === "out_of_stock" && stock !== 0) status = "active";
      if (before.archived_at !== null && status === "active") return "archived" as const;
      const updated = await transaction.query<{
        stock_quantity: number | null; availability_status: RinovyxInventoryAvailability;
      }>(
        `UPDATE products
            SET stock_quantity = $1, availability_status = $2, updated_at = now()
          WHERE tenant_id = $3 AND product_id = $4::uuid
          RETURNING stock_quantity, availability_status`,
        [stock, status, context.tenantId, productId]
      );
      if (updated.length !== 1) return "not_found" as const;
      await transaction.query(
        `INSERT INTO rinovyx_inventory_events
           (event_id, tenant_id, product_id, actor_user_id,
            previous_stock_quantity, new_stock_quantity,
            previous_availability_status, new_availability_status, reason)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9)`,
        [randomUUID(), context.tenantId, productId, context.userId,
         before.stock_quantity, updated[0]!.stock_quantity,
         before.availability_status, updated[0]!.availability_status,
         Object.hasOwn(update, "stockQuantity") ? "stock_recount" : "availability_change"]
      );
      return { kind: "updated" as const, inventory: updated[0]! };
    },
    async readProductCreationContext(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      activeProductLimit: number
    ) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      if (!Number.isSafeInteger(activeProductLimit) || activeProductLimit < 1) {
        throw new TypeError("Active product limit is invalid.");
      }
      const context = getTenantTransactionContext(transaction, principal);
      const stores = await transaction.query<{
        id: string;
        currency_code: string | null;
        currency_minor_unit_exponent: number | null;
      }>(
        "SELECT id, currency_code, currency_minor_unit_exponent FROM tenants WHERE id = $1 FOR UPDATE",
        [context.tenantId]
      );
      const store = stores[0];
      if (!store) return null;
      const exponent = store.currency_minor_unit_exponent;
      if ((store.currency_code === null) !== (exponent === null) ||
          (exponent !== null && (!Number.isInteger(exponent) || exponent < 0 || exponent > 3)) ||
          (store.currency_code !== null && !/^[A-Z]{3}$/u.test(store.currency_code))) {
        throw new TenantPersistenceError();
      }
      const products = await transaction.query<{ active_count: number | string }>(
        "SELECT count(*) AS active_count FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
        [context.tenantId]
      );
      const activeCount = Number(products[0]?.active_count ?? 0);
      if (!Number.isSafeInteger(activeCount) || activeCount < 0) throw new TenantPersistenceError();
      if (activeCount >= activeProductLimit) {
        return { outcome: "capacity_reached" as const, active_product_count: activeCount };
      }
      return {
        outcome: "ready" as const,
        currency_code: store.currency_code,
        currency_minor_unit_exponent: store.currency_minor_unit_exponent,
        active_product_count: activeCount
      };
    },
    async createProduct(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      productId: string,
      product: RinovyxSellerProductCreate,
      activeProductLimit: number
    ) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      if (!Number.isSafeInteger(activeProductLimit) || activeProductLimit < 1) {
        throw new TypeError("Active product limit is invalid.");
      }
      const context = getTenantTransactionContext(transaction, principal);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(productId)) {
        throw new TypeError("productId must be a UUID.");
      }
      if (!product || typeof product !== "object") {
        throw new TypeError("Product input is invalid.");
      }
      if (typeof product.name !== "string" || product.name !== product.name.trim() ||
          product.name.length < 1 || product.name.length > 160) {
        throw new TypeError("Product name is invalid.");
      }
      if (product.description !== null &&
          (typeof product.description !== "string" || product.description !== product.description.trim() ||
           product.description.length > 2000)) {
        throw new TypeError("Product description is invalid.");
      }
      if (product.sku !== null &&
          (typeof product.sku !== "string" || product.sku !== product.sku.trim() ||
           product.sku.length < 1 || product.sku.length > 64)) {
        throw new TypeError("Product SKU is invalid.");
      }
      if (product.categoryCode !== null && !isRinovyxProductCategoryCode(product.categoryCode)) {
        throw new TypeError("Product category is invalid.");
      }
      if (typeof product.priceMinorUnits !== "string" ||
          !/^(0|[1-9][0-9]{0,18})$/u.test(product.priceMinorUnits) ||
          BigInt(product.priceMinorUnits) > 9223372036854775807n) {
        throw new TypeError("Product price in minor units is invalid.");
      }
      if (product.stockQuantity !== null &&
          (!Number.isSafeInteger(product.stockQuantity) ||
           product.stockQuantity < 0 || product.stockQuantity > 2147483647)) {
        throw new TypeError("Product stock quantity is invalid.");
      }

      const stores = await transaction.query<{ id: string }>(
        "SELECT id FROM tenants WHERE id = $1 FOR UPDATE",
        [context.tenantId]
      );
      if (stores.length !== 1) throw new TenantPersistenceError();
      const counts = await transaction.query<{ active_count: number | string }>(
        "SELECT count(*) AS active_count FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
        [context.tenantId]
      );
      const activeCount = Number(counts[0]?.active_count ?? 0);
      if (!Number.isSafeInteger(activeCount) || activeCount < 0) throw new TenantPersistenceError();
      if (activeCount >= activeProductLimit) return "capacity_reached" as const;

      const availabilityStatus = product.stockQuantity === 0 ? "out_of_stock" : "active";
      await transaction.query(
        `INSERT INTO products
           (product_id, tenant_id, name, description, sku, category_code, price_minor_units,
            stock_quantity, availability_status)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [productId, context.tenantId, product.name, product.description, product.sku,
         product.categoryCode, product.priceMinorUnits, product.stockQuantity, availabilityStatus]
      );
      if (product.stockQuantity !== null) {
        await transaction.query(
          `INSERT INTO rinovyx_inventory_events
             (event_id, tenant_id, product_id, actor_user_id,
              previous_stock_quantity, new_stock_quantity,
              previous_availability_status, new_availability_status, reason)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, NULL, $5, 'active', $6, 'seller_update')`,
          [randomUUID(), context.tenantId, productId, context.userId,
           product.stockQuantity, availabilityStatus]
        );
      }
      return "created" as const;
    },
    async archiveProduct(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      productId: string,
      archived: boolean,
      activeProductLimit: number
    ) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(productId)) {
        throw new TypeError("productId must be a UUID.");
      }
      if (typeof archived !== "boolean" || !Number.isSafeInteger(activeProductLimit) || activeProductLimit < 1) {
        throw new TypeError("Archive state or product limit is invalid.");
      }
      const stores = await transaction.query<{ id: string }>(
        "SELECT id FROM tenants WHERE id = $1 FOR UPDATE", [context.tenantId]
      );
      if (stores.length !== 1) return "not_found" as const;
      const current = await transaction.query<{ archived_at: Date | string | null }>(
        `SELECT archived_at FROM products
          WHERE tenant_id = $1 AND product_id = $2::uuid
          FOR UPDATE`,
        [context.tenantId, productId]
      );
      if (current.length !== 1) return "not_found" as const;
      if (!archived && current[0]!.archived_at !== null) {
        const products = await transaction.query<{ active_count: number | string }>(
          "SELECT count(*) AS active_count FROM products WHERE tenant_id = $1 AND archived_at IS NULL",
          [context.tenantId]
        );
        const activeCount = Number(products[0]?.active_count ?? 0);
        if (!Number.isSafeInteger(activeCount) || activeCount < 0) throw new TenantPersistenceError();
        if (activeCount >= activeProductLimit) return "capacity_reached" as const;
      }
      const rows = await transaction.query<{ product_id: string }>(
        `UPDATE products
            SET archived_at = CASE WHEN $1::boolean THEN COALESCE(archived_at, now())
                                   ELSE NULL END,
                updated_at = now()
          WHERE tenant_id = $2 AND product_id = $3::uuid
        RETURNING product_id::text AS product_id`,
        [archived, context.tenantId, productId]
      );
      return rows.length === 1 ? "updated" as const : "not_found" as const;
    },
    async updateProduct(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      productId: string,
      updates: readonly RinovyxSellerProductUpdate[]
    ) {
      if (!active) throw new RinovyxSellerStoreCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(productId)) {
        throw new TypeError("productId must be a UUID.");
      }
      if (!Array.isArray(updates) || updates.length === 0 || updates.length > 5) {
        throw new TypeError("At least one supported product update is required.");
      }

      const columns: Record<RinovyxSellerProductUpdateField, string> = {
        name: "name",
        description: "description",
        sku: "sku",
        categoryCode: "category_code",
        priceMinorUnits: "price_minor_units"
      };
      const seen = new Set<RinovyxSellerProductUpdateField>();
      const assignments: string[] = [];
      const values: unknown[] = [];
      for (const update of updates) {
        if (!update || !Object.hasOwn(columns, update.field) || seen.has(update.field) ||
            (update.value !== null && typeof update.value !== "string")) {
          throw new TypeError("Product update contains an unsupported or duplicate field.");
        }
        if (update.field === "name" &&
            (update.value === null || update.value.trim().length === 0 || update.value.length > 160)) {
          throw new TypeError("Product name is invalid.");
        }
        if (update.field === "description" &&
            update.value !== null && update.value.length > 2000) {
          throw new TypeError("Product description is invalid.");
        }
        if (update.field === "sku" &&
            update.value !== null && (update.value.trim().length === 0 || update.value.length > 64)) {
          throw new TypeError("Product SKU is invalid.");
        }
        if (update.field === "categoryCode" &&
            update.value !== null && !isRinovyxProductCategoryCode(update.value)) {
          throw new TypeError("Product category is invalid.");
        }
        if (update.field === "priceMinorUnits" &&
            (update.value === null || !/^(0|[1-9][0-9]{0,18})$/u.test(update.value) ||
             BigInt(update.value) > 9223372036854775807n)) {
          throw new TypeError("Product price in minor units is invalid.");
        }
        seen.add(update.field);
        values.push(update.value);
        assignments.push(columns[update.field as RinovyxSellerProductUpdateField] + " = $" + values.length);
      }

      const stores = await transaction.query<{ id: string }>(
        "SELECT id FROM tenants WHERE id = $1 FOR UPDATE",
        [context.tenantId]
      );
      if (stores.length !== 1) return false;

      values.push(new Date());
      assignments.push("updated_at = $" + values.length);
      values.push(context.tenantId, productId);
      const rows = await transaction.query<{ product_id: string }>(
        `UPDATE products SET ${assignments.join(", ")}
          WHERE tenant_id = $${values.length - 1}
            AND product_id = $${values.length}::uuid
          RETURNING product_id::text AS product_id`,
        values
      );
      return rows.length === 1;
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-seller-store-operations",
    version: "1.0.0",
    dependencies: ["rinovyx-seller-store"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });

  return Object.freeze({ module, port });
}
