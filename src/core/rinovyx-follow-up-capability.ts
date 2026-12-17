import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import type { TenantTransaction } from "../persistence/tenant-transaction.js";
import { getTenantTransactionContext } from "../persistence/tenant-transaction.js";

export type RinovyxFollowUpStatus = "open" | "completed" | "cancelled";
export interface RinovyxFollowUpRecord {
  readonly follow_up_id: string;
  readonly customer_id: string;
  readonly title: string;
  readonly due_at: Date | string;
  readonly notes: string | null;
  readonly status: RinovyxFollowUpStatus;
  readonly completed_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}
export interface RinovyxFollowUpFilters {
  readonly status: RinovyxFollowUpStatus | null;
  readonly customerId: string | null;
}
export interface RinovyxFollowUpRecoveryContext {
  readonly customerName: string;
  readonly recordType: "lead" | "customer";
  readonly source: "manual" | "instagram" | "website" | "referral" | "other" | "unknown";
  readonly createdAt: Date | string;
  readonly openFollowUpCount: number;
  readonly lastCompletedFollowUpAt: Date | string | null;
  readonly hasOrder: boolean;
}
export interface RinovyxFollowUpCreateInput {
  readonly followUpId: string;
  readonly customerId: string;
  readonly title: string;
  readonly dueAt: string;
  readonly notes: string | null;
}
export interface RinovyxFollowUpUpdateField {
  readonly column: "title" | "due_at" | "notes" | "status";
  readonly value: string | null;
}
export interface RinovyxFollowUpCapabilityPort {
  readFollowUps(transaction: TenantTransaction, principal: AuthenticatedPrincipal, filters: RinovyxFollowUpFilters): Promise<readonly RinovyxFollowUpRecord[]>;
  readRecoveryContext(transaction: TenantTransaction, principal: AuthenticatedPrincipal, customerId: string): Promise<RinovyxFollowUpRecoveryContext | null>;
  createFollowUp(transaction: TenantTransaction, principal: AuthenticatedPrincipal, input: RinovyxFollowUpCreateInput): Promise<"created" | "not_found">;
  updateFollowUp(transaction: TenantTransaction, principal: AuthenticatedPrincipal, followUpId: string, updates: readonly RinovyxFollowUpUpdateField[]): Promise<"updated" | "not_found">;
}
export class RinovyxFollowUpCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX follow-up capability is not running.");
    this.name = "RinovyxFollowUpCapabilityUnavailableError";
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const UPDATE_COLUMNS = new Set(["title", "due_at", "notes", "status"]);
const STATUSES = ["open", "completed", "cancelled"] as const;

function tenantIdFor(transaction: TenantTransaction, principal: AuthenticatedPrincipal): string {
  return getTenantTransactionContext(transaction, principal).tenantId;
}

export function createRinovyxFollowUpCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxFollowUpCapabilityPort;
} {
  let active = false;
  const assertActive = () => {
    if (!active) throw new RinovyxFollowUpCapabilityUnavailableError();
  };
  const portImplementation: RinovyxFollowUpCapabilityPort = {
    async readFollowUps(transaction, principal, filters) {
      assertActive();
      if (!filters || (filters.status !== null && !STATUSES.includes(filters.status)) ||
          (filters.customerId !== null && !UUID_PATTERN.test(filters.customerId))) {
        throw new TypeError("Follow-up filters are invalid.");
      }
      const tenantId = tenantIdFor(transaction, principal);
      return transaction.query<RinovyxFollowUpRecord>(
        `SELECT follow_up_id::text AS follow_up_id, customer_id::text AS customer_id,
                title, due_at, notes, status, completed_at, created_at, updated_at
           FROM customer_follow_ups
          WHERE tenant_id = $1
            AND ($2::text IS NULL OR status = $2)
            AND ($3::uuid IS NULL OR customer_id = $3::uuid)
          ORDER BY (status = 'open') DESC, due_at ASC, follow_up_id ASC
          LIMIT 100`, [tenantId, filters.status, filters.customerId]
      );
    },

    async readRecoveryContext(transaction, principal, customerId) {
      assertActive();
      if (!UUID_PATTERN.test(customerId)) throw new TypeError("Customer ID is invalid.");
      const tenantId = tenantIdFor(transaction, principal);
      const rows = await transaction.query<{
        name: string;
        record_type: "lead" | "customer";
        source: RinovyxFollowUpRecoveryContext["source"];
        created_at: Date | string;
        open_follow_up_count: number;
        last_completed_follow_up_at: Date | string | null;
        has_order: boolean;
      }>(
        `SELECT c.name, c.record_type, c.source, c.created_at,
                (SELECT count(*)::int FROM customer_follow_ups f
                  WHERE f.tenant_id = c.tenant_id AND f.customer_id = c.customer_id AND f.status = 'open')
                  AS open_follow_up_count,
                (SELECT max(f.completed_at) FROM customer_follow_ups f
                  WHERE f.tenant_id = c.tenant_id AND f.customer_id = c.customer_id AND f.status = 'completed')
                  AS last_completed_follow_up_at,
                EXISTS (SELECT 1 FROM orders o
                  WHERE o.tenant_id = c.tenant_id AND o.customer_id = c.customer_id
                    AND o.status IN ('confirmed', 'fulfilled')) AS has_order
           FROM customers c
          WHERE c.tenant_id = $1 AND c.customer_id = $2::uuid AND c.archived_at IS NULL`,
        [tenantId, customerId]
      );
      const row = rows[0];
      return row ? {
        customerName: row.name,
        recordType: row.record_type,
        source: row.source,
        createdAt: row.created_at,
        openFollowUpCount: row.open_follow_up_count,
        lastCompletedFollowUpAt: row.last_completed_follow_up_at,
        hasOrder: row.has_order
      } : null;
    },

    async createFollowUp(transaction, principal, input) {
      assertActive();
      if (!input || !UUID_PATTERN.test(input.followUpId) || !UUID_PATTERN.test(input.customerId) ||
          typeof input.title !== "string" || !input.title.trim() || input.title.length > 160 ||
          typeof input.dueAt !== "string" || !Number.isFinite(Date.parse(input.dueAt)) ||
          (input.notes !== null && (typeof input.notes !== "string" || input.notes.length > 1000))) {
        throw new TypeError("Follow-up create input is invalid.");
      }
      const tenantId = tenantIdFor(transaction, principal);
      const inserted = await transaction.query<{ follow_up_id: string }>(
        `INSERT INTO customer_follow_ups
           (follow_up_id, tenant_id, customer_id, title, due_at, notes)
         SELECT $1::uuid, $2, customer_id, $4, $5::timestamptz, $6
           FROM customers
          WHERE tenant_id = $2 AND customer_id = $3::uuid AND archived_at IS NULL
         RETURNING follow_up_id::text AS follow_up_id`,
        [input.followUpId, tenantId, input.customerId, input.title, input.dueAt, input.notes]
      );
      return inserted.length === 0 ? "not_found" : "created";
    },

    async updateFollowUp(transaction, principal, followUpId, updates) {
      assertActive();
      if (!UUID_PATTERN.test(followUpId) || !Array.isArray(updates) || updates.length === 0 ||
          new Set(updates.map(item => item?.column)).size !== updates.length || updates.some(item =>
            !item || typeof item !== "object" || !UPDATE_COLUMNS.has(item.column) ||
            (item.value !== null && typeof item.value !== "string") ||
            (item.column === "title" && (typeof item.value !== "string" || !item.value.trim() || item.value.length > 160)) ||
            (item.column === "status" && !STATUSES.includes(item.value as RinovyxFollowUpStatus)) ||
            (item.column === "due_at" && (typeof item.value !== "string" || !Number.isFinite(Date.parse(item.value)))) ||
            (item.column === "notes" && item.value !== null && item.value.length > 1000)
          )) {
        throw new TypeError("Follow-up update fields are invalid.");
      }
      const tenantId = tenantIdFor(transaction, principal);
      const assignments = updates.map((item, index) =>
        `${item.column} = $${index + 1}${item.column === "due_at" ? "::timestamptz" : ""}`);
      const values: unknown[] = updates.map(item => item.value);
      const statusIndex = updates.findIndex(item => item.column === "status");
      if (statusIndex >= 0) {
        assignments.push(`completed_at = CASE WHEN $${statusIndex + 1}::text = 'completed' THEN now() ELSE NULL END`);
      }
      assignments.push("updated_at = now()");
      values.push(followUpId, tenantId);
      const rows = await transaction.query<{ follow_up_id: string }>(
        `UPDATE customer_follow_ups SET ${assignments.join(", ")}
          WHERE follow_up_id = $${values.length - 1}::uuid AND tenant_id = $${values.length}
          RETURNING follow_up_id::text AS follow_up_id`, values
      );
      return rows.length === 0 ? "not_found" : "updated";
    }
  };
  const port = Object.freeze(portImplementation);

  const module: CoreModule = Object.freeze({
    id: "rinovyx-follow-up-operations",
    version: "1.0.0",
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
