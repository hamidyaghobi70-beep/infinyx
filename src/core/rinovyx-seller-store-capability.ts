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
