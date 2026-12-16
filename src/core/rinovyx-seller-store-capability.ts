import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import {
  getTenantTransactionContext,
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
  /**
   * Read the bounded seller catalogue through the same live authorized tenant
   * transaction. The request's tenant selector is never accepted by this port.
   */
  readProducts(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    includeArchived: boolean
  ): Promise<readonly RinovyxSellerProductRecord[]>;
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
