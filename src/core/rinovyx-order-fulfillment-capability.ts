import { randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import type { RinovyxOrderStateTransitionCapabilityPort } from "./rinovyx-order-state-transition-capability.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export type RinovyxFulfillmentStatus = "not_started" | "preparing" | "dispatched" | "completed";
export type RinovyxFulfillmentAdvanceResult =
  | { readonly status: "not_found" }
  | { readonly status: "order_not_confirmed" }
  | { readonly status: "terminal" }
  | { readonly status: "delivery_confirmation_required" }
  | { readonly status: "advanced"; readonly fulfillmentStatus: "preparing" | "dispatched" };

export type RinovyxDeliveryNoticeResult =
  | { readonly status: "awaiting_buyer"; readonly replayed?: boolean; readonly noticeAt?: string; readonly deadlineAt?: string }
  | { readonly status: "notice_already_recorded"; readonly replayed?: boolean; readonly noticeAt?: string; readonly deadlineAt?: string }
  | { readonly status: "not_found" | "not_dispatched" | "seller_acceptance_required" | "buyer_credential_unavailable" | "unauthorized" | "unavailable" };

export interface RinovyxOrderFulfillmentCapabilityPort {
  advanceFulfillment(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string,
    note: string | null
  ): Promise<RinovyxFulfillmentAdvanceResult>;
  recordDeliveryNotice(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string,
    idempotencyKey: string
  ): Promise<RinovyxDeliveryNoticeResult>;
}

export class RinovyxOrderFulfillmentCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX order-fulfillment capability is not running.");
    this.name = "RinovyxOrderFulfillmentCapabilityUnavailableError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const NEXT: Readonly<Record<RinovyxFulfillmentStatus, "preparing" | "dispatched" | null>> = {
  not_started: "preparing",
  preparing: "dispatched",
  dispatched: null,
  completed: null
};

export function createRinovyxOrderFulfillmentCapability(_stateTransitionCapability: RinovyxOrderStateTransitionCapabilityPort): {
  readonly module: CoreModule;
  readonly port: RinovyxOrderFulfillmentCapabilityPort;
} {
  let active = false;
  const port: RinovyxOrderFulfillmentCapabilityPort = Object.freeze({
    async advanceFulfillment(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string,
      note: string | null
    ): Promise<RinovyxFulfillmentAdvanceResult> {
      if (!active) throw new RinovyxOrderFulfillmentCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }
      if (note !== null && (typeof note !== "string" || note !== note.trim() ||
          note.length > 500 || CONTROL.test(note))) {
        throw new TypeError("Fulfillment note is invalid.");
      }

      const rows = await transaction.query<{
        status: string;
        fulfillment_status: RinovyxFulfillmentStatus;
      }>(
        `SELECT status, fulfillment_status
           FROM orders
          WHERE tenant_id = $1 AND order_id = $2::uuid
          FOR UPDATE`,
        [context.tenantId, orderId]
      );
      const order = rows[0];
      if (!order) return { status: "not_found" };
      if (order.status !== "confirmed" && order.status !== "fulfilled") {
        return { status: "order_not_confirmed" };
      }
      // A seller dispatch is not proof of delivery. Until the persisted buyer
      // confirmation/objection window is wired, never auto-complete here.
      if (order.fulfillment_status === "dispatched") {
        return { status: "delivery_confirmation_required" };
      }
      const next = NEXT[order.fulfillment_status];
      if (!next) return { status: "terminal" };

      await transaction.query(
        "UPDATE orders SET fulfillment_status = $1::varchar, updated_at = now() WHERE tenant_id = $2 AND order_id = $3::uuid",
        [next, context.tenantId, orderId]
      );
      await transaction.query(
        `INSERT INTO rinovyx_order_fulfillment_events
           (event_id, tenant_id, order_id, actor_user_id, previous_status, new_status, note)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7)`,
        [randomUUID(), context.tenantId, orderId, principal.userId, order.fulfillment_status, next, note]
      );
      return { status: "advanced", fulfillmentStatus: next };
    },
    async recordDeliveryNotice(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string,
      idempotencyKey: string
    ): Promise<RinovyxDeliveryNoticeResult> {
      if (!active) throw new RinovyxOrderFulfillmentCapabilityUnavailableError();
      getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }
      if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{16,96}$/u.test(idempotencyKey)) {
        throw new TypeError("Delivery notice idempotency key is invalid.");
      }
      const rows = await transaction.query<{ result: unknown }>(
        "SELECT public.rinovyx_record_delivery_notice($1::uuid, $2::text) AS result",
        [orderId, idempotencyKey]
      );
      const result = rows[0]?.result;
      if (!result || typeof result !== "object" || Array.isArray(result) ||
          typeof (result as Record<string, unknown>).status !== "string") {
        return { status: "unavailable" };
      }
      const payload = result as Record<string, unknown>;
      const allowedFields = new Set(["status", "replayed", "noticeAt", "deadlineAt"]);
      const status = payload.status;
      if (Object.keys(payload).some(key => !allowedFields.has(key)) ||
          typeof status !== "string" || !new Set([
            "awaiting_buyer", "not_found", "not_dispatched", "seller_acceptance_required",
            "buyer_credential_unavailable", "unauthorized", "notice_already_recorded"
          ]).has(status) ||
          (payload.replayed !== undefined && typeof payload.replayed !== "boolean") ||
          (payload.noticeAt !== undefined && (typeof payload.noticeAt !== "string" || !Number.isFinite(Date.parse(payload.noticeAt)))) ||
          (payload.deadlineAt !== undefined && (typeof payload.deadlineAt !== "string" || !Number.isFinite(Date.parse(payload.deadlineAt)))) ||
          (status !== "awaiting_buyer" && status !== "notice_already_recorded" &&
            (payload.noticeAt !== undefined || payload.deadlineAt !== undefined))) {
        return { status: "unavailable" };
      }
      if (status === "awaiting_buyer" || status === "notice_already_recorded") {
        return {
          status,
          ...(payload.replayed === undefined ? {} : { replayed: payload.replayed }),
          ...(payload.noticeAt === undefined ? {} : { noticeAt: payload.noticeAt }),
          ...(payload.deadlineAt === undefined ? {} : { deadlineAt: payload.deadlineAt })
        };
      }
      return { status, ...(payload.replayed === undefined ? {} : { replayed: payload.replayed }) } as RinovyxDeliveryNoticeResult;
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-order-fulfillment-operations",
    version: "1.0.0",
    dependencies: ["rinovyx-order-fulfillment", "rinovyx-order-state-transitions"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
