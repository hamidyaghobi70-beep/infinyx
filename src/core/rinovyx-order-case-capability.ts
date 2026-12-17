import { randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import { getTenantTransactionContext, type TenantTransaction } from "../persistence/tenant-transaction.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const RESPONSE_EVENT: Readonly<Record<string, string>> = {
  received: "seller_received",
  reviewing: "seller_reviewing",
  need_buyer_action: "buyer_action_requested",
  cannot_process: "seller_cannot_process",
  closed_no_order_change: "case_closed_no_order_change"
};

export interface RinovyxOrderCaseRow {
  readonly case_id: string;
  readonly case_type: string;
  readonly reason_code: string;
  readonly state: string;
  readonly seller_response_code: string | null;
  readonly buyer_response_code: string | null;
  readonly submitted_at: Date | string;
  readonly updated_at: Date | string;
  readonly closed_at: Date | string | null;
}

export interface RinovyxOrderCaseEventRow {
  readonly case_id: string;
  readonly actor_kind: string;
  readonly event_code: string;
  readonly occurred_at: Date | string;
}

export type RinovyxOrderCaseResponseCode =
  | "received"
  | "reviewing"
  | "need_buyer_action"
  | "cannot_process"
  | "closed_no_order_change";

export interface RinovyxOrderCaseCapabilityPort {
  listOrderCases(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string
  ): Promise<{ cases: readonly RinovyxOrderCaseRow[]; events: readonly RinovyxOrderCaseEventRow[] }>;
  respondToOrderCase(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string,
    caseId: string,
    responseCode: RinovyxOrderCaseResponseCode
  ): Promise<"not_found" | "already_closed" | "closed" | "responded">;
}

export class RinovyxOrderCaseCapabilityUnavailableError extends Error {
  constructor() {
    super("The RINOVYX order-case capability is not running.");
    this.name = "RinovyxOrderCaseCapabilityUnavailableError";
  }
}

/** Tenant-scoped seller case review. This capability cannot refund or mutate order state. */
export function createRinovyxOrderCaseCapability(): {
  readonly module: {
    readonly id: "rinovyx-order-case";
    readonly version: "1.0.0";
    start(): Promise<void>;
    stop(): Promise<void>;
  };
  readonly port: RinovyxOrderCaseCapabilityPort;
} {
  let active = false;
  const module = {
    id: "rinovyx-order-case" as const,
    version: "1.0.0" as const,
    async start() { active = true; },
    async stop() { active = false; }
  };
  const port: RinovyxOrderCaseCapabilityPort = {
    async listOrderCases(transaction, principal, orderId) {
      if (!active) throw new RinovyxOrderCaseCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }
      const cases = await transaction.query<RinovyxOrderCaseRow>(
        `SELECT case_id::text AS case_id, case_type, reason_code, state,
                seller_response_code, buyer_response_code, submitted_at, updated_at, closed_at
           FROM rinovyx_public_order_cases
          WHERE tenant_id = $1 AND order_id = $2::uuid
          ORDER BY submitted_at DESC LIMIT 100`,
        [context.tenantId, orderId]
      );
      const ids = cases.map(row => row.case_id);
      const events = ids.length ? await transaction.query<RinovyxOrderCaseEventRow>(
        `SELECT case_id::text AS case_id, actor_kind, event_code, occurred_at
           FROM rinovyx_public_order_case_events
          WHERE tenant_id = $1 AND case_id = ANY($2::uuid[])
          ORDER BY occurred_at, event_id`,
        [context.tenantId, ids]
      ) : [];
      return { cases, events };
    },

    async respondToOrderCase(transaction, principal, orderId, caseId, responseCode) {
      if (!active) throw new RinovyxOrderCaseCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId) ||
          typeof caseId !== "string" || !UUID.test(caseId) ||
          !Object.hasOwn(RESPONSE_EVENT, responseCode)) {
        throw new TypeError("Invalid order-case selector or response code.");
      }
      const locked = await transaction.query<{ state: string }>(
        `SELECT state FROM rinovyx_public_order_cases
          WHERE tenant_id = $1 AND order_id = $2::uuid AND case_id = $3::uuid
          FOR UPDATE`,
        [context.tenantId, orderId, caseId]
      );
      if (!locked[0]) return "not_found";
      if (locked[0].state === "closed") return "already_closed";
      const nextState = responseCode === "closed_no_order_change" ? "closed" : "responded";
      await transaction.query(
        `UPDATE rinovyx_public_order_cases
            SET state = $1, seller_response_code = $2,
                seller_actor_user_id = $3::uuid, updated_at = clock_timestamp(),
                closed_at = CASE WHEN $1 = 'closed' THEN clock_timestamp() ELSE NULL END
          WHERE tenant_id = $4 AND order_id = $5::uuid AND case_id = $6::uuid`,
        [nextState, responseCode, principal.userId, context.tenantId, orderId, caseId]
      );
      await transaction.query(
        `INSERT INTO rinovyx_public_order_case_events
           (event_id, tenant_id, case_id, actor_kind, actor_user_id, event_code)
         VALUES ($1::uuid, $2, $3::uuid, 'seller', $4::uuid, $5)`,
        [randomUUID(), context.tenantId, caseId, principal.userId, RESPONSE_EVENT[responseCode]]
      );
      return nextState;
    }
  };
  return { module, port };
}
