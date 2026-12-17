import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export type RinovyxCustomerRecordType = "lead" | "customer";

export interface RinovyxCustomerRecord {
  readonly customer_id: string;
  readonly record_type: RinovyxCustomerRecordType;
  readonly name: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly source: "manual" | "instagram" | "website" | "referral" | "other" | "unknown";
  readonly acquisition_class?: "seller_owned_channel" | "rinovyx_agent" | "rinovyx_platform" | "unknown";
  readonly acquisition_channel?: string | null;
  readonly acquisition_actor?: string;
  readonly acquisition_recorded_at?: Date | string | null;
  readonly notes: string | null;
  readonly archived_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}

export interface RinovyxCustomerReadFilters {
  readonly includeArchived: boolean;
  readonly recordType: RinovyxCustomerRecordType | null;
}

export interface RinovyxCustomerReadCapabilityPort {
  readCustomers(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    filters: RinovyxCustomerReadFilters
  ): Promise<readonly RinovyxCustomerRecord[]>;
}

export class RinovyxCustomerReadCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX customer-read capability is not running.");
    this.name = "RinovyxCustomerReadCapabilityUnavailableError";
  }
}

export function createRinovyxCustomerReadCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxCustomerReadCapabilityPort;
} {
  let active = false;

  const port: RinovyxCustomerReadCapabilityPort = Object.freeze({
    async readCustomers(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      filters: RinovyxCustomerReadFilters
    ) {
      if (!active) throw new RinovyxCustomerReadCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (!filters || typeof filters.includeArchived !== "boolean" ||
          (filters.recordType !== null && filters.recordType !== "lead" && filters.recordType !== "customer")) {
        throw new TypeError("Customer read filters are invalid.");
      }
      return transaction.query<RinovyxCustomerRecord>(
        `SELECT customer_id::text AS customer_id, record_type, name, email, phone, source,
                acquisition_class, acquisition_channel, acquisition_actor, acquisition_recorded_at, notes,
                archived_at, created_at, updated_at
           FROM customers
          WHERE tenant_id = $1 AND ($2::boolean OR archived_at IS NULL)
            AND ($3::text IS NULL OR record_type = $3)
          ORDER BY created_at DESC, customer_id DESC
          LIMIT 100`,
        [context.tenantId, filters.includeArchived, filters.recordType]
      );
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-customer-read-operations",
    version: "1.0.0",
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });

  return Object.freeze({ module, port });
}
