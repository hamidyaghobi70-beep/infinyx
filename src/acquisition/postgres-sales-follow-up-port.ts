import { randomUUID } from "node:crypto";
import type { SalesFollowUpPort } from "../agent/autonomous-sales-agent.js";
import {
  getTenantTransactionContext,
  TenantAuthorizationError,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export class SalesFollowUpCustomerNotFoundError extends Error {
  constructor() {
    super("The active tenant customer for this follow-up was not found.");
    this.name = "SalesFollowUpCustomerNotFoundError";
  }
}

/**
 * Schedules a follow-up in the existing tenant-scoped follow-up ledger.
 * It does not send a message; a separately authorized worker must deliver it.
 */
export class PostgresSalesFollowUpPort implements SalesFollowUpPort {
  constructor(private readonly transaction: TenantTransaction) {}

  async schedule(input: {
    readonly tenantId: string;
    readonly customerRef: string;
    readonly channel: "instagram" | "website";
    readonly dueAt: string;
    readonly note: string;
  }): Promise<void> {
    const context = getTenantTransactionContext(this.transaction);
    if (context.tenantId !== input.tenantId) throw new TenantAuthorizationError();
    if (!UUID_PATTERN.test(input.customerRef) ||
        !Number.isFinite(Date.parse(input.dueAt)) ||
        Date.parse(input.dueAt) <= Date.now() ||
        input.note.length > 1000) {
      throw new TypeError("AI follow-up request is invalid.");
    }

    const rows = await this.transaction.query<{ follow_up_id: string }>(
      \`INSERT INTO customer_follow_ups
         (follow_up_id, tenant_id, customer_id, title, due_at, notes)
       SELECT $1::uuid, $2, customer_id, $4, $5::timestamptz, $6
         FROM customers
        WHERE tenant_id = $2 AND customer_id = $3::uuid AND archived_at IS NULL
       RETURNING follow_up_id::text AS follow_up_id\`,
      [
        randomUUID(),
        input.tenantId,
        input.customerRef,
        "AI sales follow-up (" + input.channel + ")",
        new Date(input.dueAt).toISOString(),
        input.note
      ]
    );
    if (rows.length === 0) throw new SalesFollowUpCustomerNotFoundError();
  }
}
