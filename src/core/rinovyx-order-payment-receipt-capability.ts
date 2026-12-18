import { randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "./authenticated-principal.js";
import type { CoreModule } from "./contracts.js";
import {
  getTenantTransactionContext,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

export interface RinovyxOrderPaymentReceiptRecord {
  readonly receipt_id: string;
  readonly order_id: string;
  readonly received_at: Date | string;
  readonly amount_minor_units: string;
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
  readonly idempotency_key: string;
}

export type RinovyxOrderPaymentReceiptResult =
  | { readonly kind: "not_found" }
  | { readonly kind: "order_not_payable" }
  | { readonly kind: "conflict" }
  | {
      readonly kind: "recorded";
      readonly receipt: RinovyxOrderPaymentReceiptRecord;
      readonly replay: boolean;
    };

export interface RinovyxOrderPaymentReceiptCapabilityPort {
  recordSellerPaymentReceipt(
    transaction: TenantTransaction,
    principal: AuthenticatedPrincipal,
    orderId: string,
    idempotencyKey: string
  ): Promise<RinovyxOrderPaymentReceiptResult>;
}

export class RinovyxOrderPaymentReceiptCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX order-payment-receipt capability is not running.");
    this.name = "RinovyxOrderPaymentReceiptCapabilityUnavailableError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{16,128}$/u;

export function createRinovyxOrderPaymentReceiptCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxOrderPaymentReceiptCapabilityPort;
} {
  let active = false;
  const port: RinovyxOrderPaymentReceiptCapabilityPort = Object.freeze({
    async recordSellerPaymentReceipt(
      transaction: TenantTransaction,
      principal: AuthenticatedPrincipal,
      orderId: string,
      idempotencyKey: string
    ): Promise<RinovyxOrderPaymentReceiptResult> {
      if (!active) throw new RinovyxOrderPaymentReceiptCapabilityUnavailableError();
      const context = getTenantTransactionContext(transaction, principal);
      if (typeof orderId !== "string" || !UUID.test(orderId)) {
        throw new TypeError("orderId must be a UUID.");
      }
      if (typeof idempotencyKey !== "string" || !IDEMPOTENCY_KEY.test(idempotencyKey)) {
        throw new TypeError("Payment receipt idempotency key is invalid.");
      }

      const orders = await transaction.query<{
        status: string;
        total_minor_units: string;
        currency_code: string;
        currency_minor_unit_exponent: number;
        financial_snapshot_id: string | null;
        calculation_version: string | null;
        payable_total_minor_units: string | null;
      }>(
        `SELECT orders.status, orders.total_minor_units::text, orders.currency_code,
                orders.currency_minor_unit_exponent,
                snapshot.snapshot_id::text AS financial_snapshot_id,
                snapshot.calculation_version,
                snapshot.payable_total_minor_units::text AS payable_total_minor_units
           FROM orders
           LEFT JOIN rinovyx_order_financial_snapshots AS snapshot
             ON snapshot.tenant_id = orders.tenant_id AND snapshot.order_id = orders.order_id
          WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid
          FOR UPDATE OF orders`,
        [context.tenantId, orderId]
      );
      const order = orders[0];
      if (!order) return { kind: "not_found" };
      if (order.status !== "confirmed" && order.status !== "fulfilled") {
        return { kind: "order_not_payable" };
      }

      const existing = await transaction.query<RinovyxOrderPaymentReceiptRecord>(
        `SELECT receipt_id::text, order_id::text, received_at,
                amount_minor_units::text, currency_code,
                currency_minor_unit_exponent, idempotency_key
           FROM rinovyx_order_payment_receipts
          WHERE tenant_id = $1 AND (order_id = $2::uuid OR idempotency_key = $3)
          LIMIT 1`,
        [context.tenantId, orderId, idempotencyKey]
      );
      if (existing[0]) {
        if (existing[0].order_id === orderId &&
            existing[0].idempotency_key === idempotencyKey) {
          return { kind: "recorded", receipt: existing[0], replay: true };
        }
        return { kind: "conflict" };
      }

      const inserted = await transaction.query<RinovyxOrderPaymentReceiptRecord>(
        `INSERT INTO rinovyx_order_payment_receipts
           (receipt_id, tenant_id, order_id, amount_minor_units, currency_code,
            currency_minor_unit_exponent, recorded_by_user_id, idempotency_key,
            financial_snapshot_id, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, $4::bigint, $5, $6, $7::uuid, $8, $9::uuid, $10)
         ON CONFLICT DO NOTHING
         RETURNING receipt_id::text, order_id::text, received_at,
                   amount_minor_units::text, currency_code,
                   currency_minor_unit_exponent, idempotency_key`,
        [randomUUID(), context.tenantId, orderId,
         order.payable_total_minor_units ?? order.total_minor_units,
         order.currency_code, order.currency_minor_unit_exponent, principal.userId,
         idempotencyKey, order.financial_snapshot_id, order.calculation_version]
      );
      const receipt = inserted[0];
      if (!receipt) return { kind: "conflict" };
      return { kind: "recorded", receipt, replay: false };
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-order-payment-receipts",
    version: "1.0.0",
    dependencies: ["rinovyx-order-fulfillment"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
