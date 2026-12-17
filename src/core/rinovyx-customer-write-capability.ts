import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import type { TenantTransaction } from "../persistence/tenant-transaction.js";
import { getTenantTransactionContext } from "../persistence/tenant-transaction.js";

export type RinovyxCustomerWriteRecordType = "lead" | "customer";
export type RinovyxCustomerWriteSource = "manual" | "instagram" | "website" | "referral" | "other" | "unknown";

const CUSTOMER_UPDATE_COLUMNS = new Set(["name", "email", "phone", "source", "notes"]);
const CUSTOMER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CUSTOMER_SOURCE_VALUES = ["manual", "instagram", "website", "referral", "other", "unknown"] as const;

export interface RinovyxCustomerCreateInput {
  readonly customerId: string;
  readonly recordType: RinovyxCustomerWriteRecordType;
  readonly name: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly source: RinovyxCustomerWriteSource;
  readonly notes: string | null;
  readonly sourceCode: string | null;
}

export interface RinovyxCustomerUpdateField {
  readonly column: "name" | "email" | "phone" | "source" | "notes";
  readonly value: string | null;
}

export type RinovyxCustomerCreateResult = "created" | "campaign_not_attributable" | "merchant_suspended";
export type RinovyxCustomerUpdateResult = "updated" | "not_found" | "website_buyer_data_managed_by_platform";
export type RinovyxCustomerMutationResult = "updated" | "not_found";

export interface RinovyxCustomerWriteCapabilityPort {
  createCustomer(transaction: TenantTransaction, principal: AuthenticatedPrincipal, input: RinovyxCustomerCreateInput): Promise<RinovyxCustomerCreateResult>;
  updateCustomer(transaction: TenantTransaction, principal: AuthenticatedPrincipal, customerId: string, updates: readonly RinovyxCustomerUpdateField[]): Promise<RinovyxCustomerUpdateResult>;
  convertLead(transaction: TenantTransaction, principal: AuthenticatedPrincipal, customerId: string): Promise<RinovyxCustomerMutationResult>;
  setCustomerArchived(transaction: TenantTransaction, principal: AuthenticatedPrincipal, customerId: string, archived: boolean): Promise<RinovyxCustomerMutationResult>;
}

export class RinovyxCustomerWriteCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX customer-write capability is not running.");
    this.name = "RinovyxCustomerWriteCapabilityUnavailableError";
  }
}

function tenantIdFor(transaction: TenantTransaction, principal: AuthenticatedPrincipal): string {
  return getTenantTransactionContext(transaction, principal).tenantId;
}

export function createRinovyxCustomerWriteCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxCustomerWriteCapabilityPort;
} {
  let active = false;
  const assertActive = () => {
    if (!active) throw new RinovyxCustomerWriteCapabilityUnavailableError();
  };

  const portImplementation: RinovyxCustomerWriteCapabilityPort = {
    async createCustomer(transaction, principal, input) {
      assertActive();
      if (!input || (input.recordType !== "lead" && input.recordType !== "customer") ||
          !CUSTOMER_SOURCE_VALUES.includes(input.source) ||
          typeof input.customerId !== "string" || !CUSTOMER_ID_PATTERN.test(input.customerId) ||
          typeof input.name !== "string" || input.name.trim().length === 0 || input.name.length > 160 ||
          (input.email !== null && typeof input.email !== "string") ||
          (input.phone !== null && typeof input.phone !== "string") ||
          (input.notes !== null && typeof input.notes !== "string") ||
          (input.sourceCode !== null && (typeof input.sourceCode !== "string" || !/^[A-Z0-9]{6,32}$/u.test(input.sourceCode)))) {
        throw new TypeError("Customer create input is invalid.");
      }
      const tenantId = tenantIdFor(transaction, principal);
      let campaignId: string | null = null;
      if (input.sourceCode !== null) {
        await transaction.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          ["rinovyx-service:" + tenantId]
        );
        const activeSuspensions = await transaction.query<{ suspension_id: string }>(
          `SELECT suspension_id::text AS suspension_id
             FROM rinovyx_merchant_service_suspensions
            WHERE tenant_id = $1 AND lifted_at IS NULL
            LIMIT 1 FOR SHARE`, [tenantId]
        );
        if (activeSuspensions.length > 0) return "merchant_suspended";
        const campaigns = await transaction.query<{ campaign_id: string }>(
          `SELECT campaign_id::text AS campaign_id
             FROM marketing_campaigns
            WHERE tenant_id = $1 AND source_code = $2 AND status = $3
              AND (starts_at IS NULL OR starts_at <= now())
              AND (ends_at IS NULL OR ends_at > now())
            FOR SHARE`,
          [tenantId, input.sourceCode, "active"]
        );
        if (campaigns.length !== 1) return "campaign_not_attributable";
        campaignId = campaigns[0]!.campaign_id;
      }
      await transaction.query(
        `INSERT INTO customers
           (customer_id, tenant_id, record_type, name, email, phone, source, notes, campaign_id)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::uuid)`,
        [input.customerId, tenantId, input.recordType, input.name, input.email, input.phone, input.source, input.notes, campaignId]
      );
      return "created";
    },

    async updateCustomer(transaction, principal, customerId, updates) {
      assertActive();
      if (!CUSTOMER_ID_PATTERN.test(customerId) || !Array.isArray(updates) || updates.length === 0 ||
          new Set(updates.map(item => item?.column)).size !== updates.length || updates.some(item =>
        !item || typeof item !== "object" || !CUSTOMER_UPDATE_COLUMNS.has(item.column) ||
        (item.value !== null && typeof item.value !== "string") ||
        (item.column === "name" && (typeof item.value !== "string" || item.value.trim().length === 0 || item.value.length > 160))
      )) {
        throw new TypeError("Customer update fields are invalid.");
      }
      const tenantId = tenantIdFor(transaction, principal);
      const existing = await transaction.query<{ source: RinovyxCustomerWriteSource }>(
        "SELECT source FROM customers WHERE customer_id = $1::uuid AND tenant_id = $2 FOR UPDATE",
        [customerId, tenantId]
      );
      if (existing.length === 0) return "not_found";
      const websiteBuyer = existing[0]!.source === "website";
      if (websiteBuyer && updates.some(item =>
        item.column === "email" || item.column === "phone" || item.column === "notes" ||
        (item.column === "source" && item.value !== "website")
      )) return "website_buyer_data_managed_by_platform";
      const assignments = updates.map((item, index) => `${item.column} = $${index + 1}`);
      const values: unknown[] = updates.map(item => item.value);
      values.push(customerId, tenantId);
      const rows = await transaction.query<{ customer_id: string }>(
        `UPDATE customers SET ${assignments.join(", ")}, updated_at = now()
          WHERE customer_id = $${values.length - 1}::uuid AND tenant_id = $${values.length}
          RETURNING customer_id::text AS customer_id`, values
      );
      return rows.length === 0 ? "not_found" : "updated";
    },

    async convertLead(transaction, principal, customerId) {
      assertActive();
      if (!CUSTOMER_ID_PATTERN.test(customerId)) throw new TypeError("Customer ID is invalid.");
      const tenantId = tenantIdFor(transaction, principal);
      const rows = await transaction.query<{ record_type: RinovyxCustomerWriteRecordType }>(
        `UPDATE customers SET record_type = 'customer', converted_at = now(), updated_at = now()
          WHERE customer_id = $1::uuid AND tenant_id = $2 AND record_type = 'lead'
            AND archived_at IS NULL
          RETURNING record_type`, [customerId, tenantId]
      );
      return rows.length === 0 ? "not_found" : "updated";
    },

    async setCustomerArchived(transaction, principal, customerId, archived) {
      assertActive();
      if (!CUSTOMER_ID_PATTERN.test(customerId) || typeof archived !== "boolean") {
        throw new TypeError("Customer archive input is invalid.");
      }
      const tenantId = tenantIdFor(transaction, principal);
      const rows = await transaction.query<{ customer_id: string }>(
        `UPDATE customers SET archived_at = ${archived ? "COALESCE(archived_at, now())" : "NULL"},
                updated_at = now()
          WHERE customer_id = $1::uuid AND tenant_id = $2
          RETURNING customer_id::text AS customer_id`, [customerId, tenantId]
      );
      return rows.length === 0 ? "not_found" : "updated";
    }
  };
  const port = Object.freeze(portImplementation);

  const module: CoreModule = Object.freeze({
    id: "rinovyx-customer-write-operations",
    version: "1.0.0",
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
