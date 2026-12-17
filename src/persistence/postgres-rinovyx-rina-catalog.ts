import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import type { RinovyxRinaCatalogPort } from "../core/rinovyx-rina-tool-registry.js";
import type { PostgresPoolLike } from "./postgres-pool-adapter.js";
import { createTenantSqlPool } from "./postgres-pool-adapter.js";
import type { TenantTransaction } from "./tenant-transaction.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import type { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

interface ProductRow {
  readonly product_id: string;
  readonly name: string;
  readonly description: string | null;
  readonly sku?: string | null;
  readonly category_code: string | null;
  readonly price_minor_units: string;
  readonly currency_code: string | null;
  readonly stock_quantity: number | null;
  readonly availability_status: "active" | "out_of_stock" | "inactive";
  readonly created_at?: string;
  readonly updated_at: string;
}

function productView(row: ProductRow) {
  return Object.freeze({
    productId: row.product_id,
    name: row.name,
    description: row.description,
    ...(row.sku === undefined ? {} : { sku: row.sku }),
    categoryCode: row.category_code,
    priceMinorUnits: row.price_minor_units,
    currencyCode: row.currency_code,
    stockQuantity: row.stock_quantity,
    availabilityStatus: row.availability_status,
    ...(row.created_at === undefined ? {} : { createdAt: row.created_at }),
    updatedAt: row.updated_at
  });
}

/**
 * Read-only Rina catalog adapter. Tenant identity is captured at construction
 * and revalidated through the standard membership, permission and RLS boundary
 * for every lookup; no model-supplied tenant selector is accepted.
 */
export function createPostgresRinovyxRinaCatalog(input: {
  readonly pool: PostgresPoolLike;
  readonly principal: AuthenticatedPrincipal;
  readonly tenantId: string;
  readonly auditSink: PostgresSecurityAuditSink;
  readonly correlationId: string;
}): RinovyxRinaCatalogPort {
  if (!input?.pool || !input.principal || typeof input.tenantId !== "string" ||
      !input.tenantId.trim() || input.tenantId.length > 256 ||
      !input.auditSink || typeof input.correlationId !== "string" || !input.correlationId.trim()) {
    throw new TypeError("Authenticated tenant-scoped Rina catalog dependencies are required.");
  }

  const pool = createTenantSqlPool(input.pool);
  const authorized = <Result>(execute: (transaction: TenantTransaction) => Promise<Result>) =>
    runAuthorizedTenantOperation({
      pool,
      principal: input.principal,
      tenantId: input.tenantId,
      resourceTenantId: input.tenantId,
      permission: "marketing.read",
      audit: { sink: input.auditSink, correlationId: input.correlationId },
      execute
    });

  return Object.freeze({
    async getStoreProfile() {
      return authorized(async transaction => {
        const rows = await transaction.query<{
          name: string;
          business_description: string | null;
          website_url: string | null;
          currency_code: string | null;
        }>(
          "SELECT name, business_description, website_url, currency_code " +
          "FROM public.tenants WHERE id = $1 LIMIT 1",
          [input.tenantId]
        );
        const store = rows[0];
        return store ? Object.freeze({
          storeName: store.name,
          businessDescription: store.business_description,
          websiteUrl: store.website_url,
          currencyCode: store.currency_code
        }) : null;
      });
    },

    async search(request: Parameters<RinovyxRinaCatalogPort["search"]>[0]) {
      const query = request.query.normalize("NFC").trim();
      if (query.length > 80 || request.limit !== 20 || /[\u0000-\u001f\u007f-\u009f]/u.test(query)) {
        throw new TypeError("Invalid Rina catalog search request.");
      }
      return authorized(async transaction => {
        const rows = await transaction.query<ProductRow>(
          "SELECT p.product_id::text AS product_id, p.name, p.description, p.category_code, " +
          "p.price_minor_units::text AS price_minor_units, t.currency_code, p.stock_quantity, " +
          "p.availability_status, p.updated_at::text AS updated_at " +
          "FROM public.products p JOIN public.tenants t ON t.id = p.tenant_id " +
          "WHERE p.tenant_id = $1 AND p.archived_at IS NULL " +
          "AND ($2 = '' OR position(lower($2) in lower(coalesce(p.name, '') || ' ' || coalesce(p.description, ''))) > 0) " +
          "ORDER BY p.updated_at DESC, p.product_id ASC LIMIT 20",
          [input.tenantId, query]
        );
        return Object.freeze({ products: rows.map(productView) });
      });
    },

    async getProduct(request: Parameters<RinovyxRinaCatalogPort["getProduct"]>[0]) {
      if (!request || typeof request.productId !== "string" || !UUID.test(request.productId)) {
        throw new TypeError("Invalid Rina product identifier.");
      }
      return authorized(async transaction => {
        const rows = await transaction.query<ProductRow>(
          "SELECT p.product_id::text AS product_id, p.name, p.description, p.sku, p.category_code, " +
          "p.price_minor_units::text AS price_minor_units, t.currency_code, p.stock_quantity, " +
          "p.availability_status, p.created_at::text AS created_at, p.updated_at::text AS updated_at " +
          "FROM public.products p JOIN public.tenants t ON t.id = p.tenant_id " +
          "WHERE p.tenant_id = $1 AND p.product_id = $2::uuid AND p.archived_at IS NULL LIMIT 1",
          [input.tenantId, request.productId]
        );
        return rows[0] ? productView(rows[0]) : null;
      });
    }
  });
}
