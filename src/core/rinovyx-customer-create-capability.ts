import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export type RinovyxCustomerCreateRecordType = "lead" | "customer";
export type RinovyxCustomerCreateSource = "manual" | "instagram" | "website" | "referral" | "other" | "unknown";

export interface RinovyxCustomerCreateInput {
  readonly customerId: string;
  readonly recordType: RinovyxCustomerCreateRecordType;
  readonly name: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly source: RinovyxCustomerCreateSource;
  readonly notes: string | null;
  readonly sourceCode: string | null;
}

export type RinovyxCustomerCreateResult =
  | "created"
  | "campaign_not_attributable"
  | "merchant_suspended";

export interface RinovyxCustomerCreateCapabilityPort {
  createCustomer(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    input: RinovyxCustomerCreateInput
  ): Promise<RinovyxCustomerCreateResult>;
}

export class RinovyxCustomerCreateCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX customer-create capability is not running.");
    this.name = "RinovyxCustomerCreateCapabilityUnavailableError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SOURCES = new Set<RinovyxCustomerCreateSource>([
  "manual", "instagram", "website", "referral", "other", "unknown"
]);

export function createRinovyxCustomerCreateCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxCustomerCreateCapabilityPort;
} {
  let active = false;

  const port: RinovyxCustomerCreateCapabilityPort = Object.freeze({
    async createCustomer(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      input: RinovyxCustomerCreateInput
    ) {
      if (!active) throw new RinovyxCustomerCreateCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (!input || typeof input !== "object" || !UUID.test(input.customerId) ||
          (input.recordType !== "lead" && input.recordType !== "customer") ||
          typeof input.name !== "string" || input.name.length === 0 || input.name.length > 160 ||
          (input.email !== null && (typeof input.email !== "string" || input.email.length > 254)) ||
          (input.phone !== null && (typeof input.phone !== "string" || input.phone.length > 32)) ||
          !SOURCES.has(input.source) ||
          (input.notes !== null && (typeof input.notes !== "string" || input.notes.length > 1000)) ||
          (input.sourceCode !== null &&
            (typeof input.sourceCode !== "string" || !/^[A-Z0-9]{6,32}$/u.test(input.sourceCode)))) {
        throw new TypeError("Customer create input is invalid.");
      }

      let campaignId: string | null = null;
      if (input.sourceCode !== null) {
        // Serialize attributed acquisition against suspension enforcement.
        // The outer authorization boundary enforces merchant suspension for customer.create; this lock also serializes campaign attribution.
        await transaction.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          ["rinovyx-service:" + context.tenantId]
        );
        const activeSuspensions = await transaction.query<{ suspension_id: string }>(
          `SELECT suspension_id::text AS suspension_id
             FROM rinovyx_merchant_service_suspensions
            WHERE tenant_id = $1 AND lifted_at IS NULL
            LIMIT 1 FOR SHARE`,
          [context.tenantId]
        );
        if (activeSuspensions.length > 0) return "merchant_suspended" as const;

        const campaigns = await transaction.query<{ campaign_id: string }>(
          `SELECT campaign_id::text AS campaign_id
             FROM marketing_campaigns
            WHERE tenant_id = $1 AND source_code = $2 AND status = $3
              AND (starts_at IS NULL OR starts_at <= now())
              AND (ends_at IS NULL OR ends_at > now())
            FOR SHARE`,
          [context.tenantId, input.sourceCode, "active"]
        );
        if (campaigns.length !== 1) return "campaign_not_attributable" as const;
        campaignId = campaigns[0]!.campaign_id;
      }

      await transaction.query(
        `INSERT INTO customers
           (customer_id, tenant_id, record_type, name, email, phone, source, notes, campaign_id)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::uuid)`,
        [
          input.customerId, context.tenantId, input.recordType, input.name,
          input.email, input.phone, input.source, input.notes, campaignId
        ]
      );
      return "created" as const;
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-customer-create-operations",
    version: "1.0.0",
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });

  return Object.freeze({ module, port });
}
