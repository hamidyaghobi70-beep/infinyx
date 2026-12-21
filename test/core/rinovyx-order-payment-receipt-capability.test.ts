import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import {
  createRinovyxOrderPaymentReceiptCapability,
  RinovyxOrderPaymentReceiptCapabilityUnavailableError,
  type RinovyxOrderPaymentReceiptRecord
} from "../../src/core/rinovyx-order-payment-receipt-capability.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import { createTestPrincipal } from "../security/test-principal.js";
import {
  withTenantTransaction,
  type SqlQueryResult,
  type TenantSqlClient,
  type TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";

const tenantId = "tenant-a";
const orderId = "00000000-0000-4000-8000-000000000050";
const idempotencyKey = "seller-receipt-2026-001";
const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "order-payment-receipt-capability-test",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId
});

const receipt: RinovyxOrderPaymentReceiptRecord = {
  receipt_id: "00000000-0000-4000-8000-000000000051",
  order_id: orderId,
  received_at: new Date("2026-12-17T00:00:00.000Z"),
  amount_minor_units: "125000",
  currency_code: "IRR",
  currency_minor_unit_exponent: 0,
  idempotency_key: idempotencyKey
};

function database() {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let existing: RinovyxOrderPaymentReceiptRecord[] = [];
  let orderStatus = "confirmed";
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner", status: "active", generation: 1, version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM orders") && sql.includes("FOR UPDATE OF orders")) {
        return { rows: [{
          status: orderStatus,
          total_minor_units: "125000",
          currency_code: "IRR",
          currency_minor_unit_exponent: 0,
          financial_snapshot_id: "00000000-0000-4000-8000-000000000052",
          calculation_version: "legacy-subtotal-only-v1",
          payable_total_minor_units: "125000"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_order_payment_receipts")) {
        return { rows: existing as Row[], rowCount: existing.length };
      }
      if (sql.includes("INSERT INTO rinovyx_order_payment_receipts")) {
        return { rows: [receipt as Row], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return {
    calls, pool,
    setExisting(value: RinovyxOrderPaymentReceiptRecord[]) { existing = value; },
    setOrderStatus(value: string) { orderStatus = value; }
  };
}

function registerModules(
  core: CoreEngine,
  capability: ReturnType<typeof createRinovyxOrderPaymentReceiptCapability>
) {
  core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
  const readinessPool = { async query() { return { rows: [{ present: true }], rowCount: 1 }; } };
  for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) {
    core.register(module);
  }
  core.register(capability.module);
}

describe("RINOVYX Core seller payment receipt capability", () => {
  it("records immutable seller-reported evidence with tenant context and idempotent replay", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderPaymentReceiptCapability();
    registerModules(core, capability);
    const db = database();

    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.recordSellerPaymentReceipt(tx, principal, orderId, idempotencyKey)
    )).rejects.toBeInstanceOf(RinovyxOrderPaymentReceiptCapabilityUnavailableError);
    expect(db.calls.some(call => call.sql.includes("FROM orders"))).toBe(false);

    await core.initialize();
    await core.start();
    const created = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.recordSellerPaymentReceipt(tx, principal, orderId, idempotencyKey)
    );
    expect(created).toEqual({ kind: "recorded", receipt, replay: false });

    const insert = db.calls.find(call => call.sql.includes("INSERT INTO rinovyx_order_payment_receipts"));
    expect(insert?.values).toEqual([
      expect.any(String), tenantId, orderId, "125000", "IRR", 0,
      principal.userId, idempotencyKey,
      "00000000-0000-4000-8000-000000000052", "legacy-subtotal-only-v1"
    ]);
    expect(db.calls.some(call => /UPDATE\s+rinovyx_order_payment_receipts|DELETE\s+FROM\s+rinovyx_order_payment_receipts/iu.test(call.sql))).toBe(false);

    db.setExisting([receipt]);
    const replay = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.recordSellerPaymentReceipt(tx, principal, orderId, idempotencyKey)
    );
    expect(replay).toEqual({ kind: "recorded", receipt, replay: true });

    db.setExisting([{ ...receipt, idempotency_key: "seller-receipt-2026-002" }]);
    const conflict = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.recordSellerPaymentReceipt(tx, principal, orderId, idempotencyKey)
    );
    expect(conflict).toEqual({ kind: "conflict" });

    db.setExisting([]);
    db.setOrderStatus("draft");
    const notPayable = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.recordSellerPaymentReceipt(tx, principal, orderId, idempotencyKey)
    );
    expect(notPayable).toEqual({ kind: "order_not_payable" });

    await core.stop();
    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.recordSellerPaymentReceipt(tx, principal, orderId, idempotencyKey)
    )).rejects.toBeInstanceOf(RinovyxOrderPaymentReceiptCapabilityUnavailableError);
  });
});
