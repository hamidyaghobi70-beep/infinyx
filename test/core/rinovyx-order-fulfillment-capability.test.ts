import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import {
  createRinovyxOrderFulfillmentCapability,
  RinovyxOrderFulfillmentCapabilityUnavailableError
} from "../../src/core/rinovyx-order-fulfillment-capability.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import { createRinovyxOrderInventoryCapability } from "../../src/core/rinovyx-order-inventory-capability.js";
import { createRinovyxOrderStateTransitionCapability } from "../../src/core/rinovyx-order-state-transition-capability.js";
import { createTestPrincipal } from "../security/test-principal.js";
import {
  withTenantTransaction,
  type SqlQueryResult,
  type TenantSqlClient,
  type TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";

const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "order-fulfillment-capability-test",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId: "tenant-a"
});
const orderId = "00000000-0000-4000-8000-000000000050";

function database(
  initialStatus = "confirmed",
  initialFulfillment = "not_started",
  orderExists = true,
  deliveryNoticeResult: unknown = {
    status: "awaiting_buyer", replayed: false,
    noticeAt: "2026-12-20T18:00:00.000Z",
    deadlineAt: "2026-12-20T20:00:00.000Z"
  }
) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let releaseCount = 0;
  const state = { status: initialStatus, fulfillmentStatus: initialFulfillment };
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner", status: "active", generation: 1, version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("rinovyx_record_delivery_notice")) {
        return { rows: [{ result: deliveryNoticeResult } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
        return orderExists
          ? { rows: [{ status: state.status, fulfillment_status: state.fulfillmentStatus } as Row], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (sql.includes("UPDATE orders SET status = 'fulfilled'")) {
        state.status = "fulfilled";
        state.fulfillmentStatus = "completed";
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("UPDATE orders SET fulfillment_status")) {
        state.fulfillmentStatus = String(values?.[0]);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO rinovyx_order_fulfillment_events")) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() { releaseCount += 1; }
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return { calls, pool, state, get releaseCount() { return releaseCount; } };
}

function registerModules(
  core: CoreEngine,
  inventory: ReturnType<typeof createRinovyxOrderInventoryCapability>,
  stateTransition: ReturnType<typeof createRinovyxOrderStateTransitionCapability>,
  capability: ReturnType<typeof createRinovyxOrderFulfillmentCapability>
) {
  core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
  const readinessPool = { async query() { return { rows: [{ present: true }], rowCount: 1 }; } };
  for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) core.register(module);
  core.register(inventory.module);
  core.register(stateTransition.module);
  core.register(capability.module);
}

describe("RINOVYX Core order-fulfillment capability", () => {
  it("advances the state machine under a live authorized tenant transaction and appends each event", async () => {
    const core = new CoreEngine();
    const inventory = createRinovyxOrderInventoryCapability();
    const stateTransition = createRinovyxOrderStateTransitionCapability();
    const capability = createRinovyxOrderFulfillmentCapability(stateTransition.port);
    registerModules(core, inventory, stateTransition, capability);
    const db = database();

    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.advanceFulfillment(tx, principal, orderId, null)
    )).rejects.toBeInstanceOf(RinovyxOrderFulfillmentCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const first = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.advanceFulfillment(tx, principal, orderId, "Preparing")
    );
    const second = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.advanceFulfillment(tx, principal, orderId, "Dispatched")
    );
    const third = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.advanceFulfillment(tx, principal, orderId, "Delivery notice")
    );

    expect(first).toEqual({ status: "advanced", fulfillmentStatus: "preparing" });
    expect(second).toEqual({ status: "advanced", fulfillmentStatus: "dispatched" });
    expect(third).toEqual({ status: "delivery_confirmation_required" });
    expect(db.state).toEqual({ status: "confirmed", fulfillmentStatus: "dispatched" });
    expect(db.calls.filter(call => call.sql.includes("INSERT INTO rinovyx_order_fulfillment_events"))).toHaveLength(2);
    expect(db.calls.filter(call => call.sql.includes("FROM orders") && call.sql.includes("FOR UPDATE")))
      .toHaveLength(3);
    expect(db.releaseCount).toBe(4);

    await core.stop();
    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.advanceFulfillment(tx, principal, orderId, null)
    )).rejects.toBeInstanceOf(RinovyxOrderFulfillmentCapabilityUnavailableError);
  });

  it("records a delivery notice through the active Core capability and preserves the database idempotency result", async () => {
    const core = new CoreEngine();
    const inventory = createRinovyxOrderInventoryCapability();
    const stateTransition = createRinovyxOrderStateTransitionCapability();
    const capability = createRinovyxOrderFulfillmentCapability(stateTransition.port);
    registerModules(core, inventory, stateTransition, capability);
    const db = database();
    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.recordDeliveryNotice(tx, principal, orderId, "delivery-notice-key-0001")
    )).rejects.toBeInstanceOf(RinovyxOrderFulfillmentCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const result = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.recordDeliveryNotice(tx, principal, orderId, "delivery-notice-key-0001")
    );
    expect(result).toEqual({
      status: "awaiting_buyer", replayed: false,
      noticeAt: "2026-12-20T18:00:00.000Z",
      deadlineAt: "2026-12-20T20:00:00.000Z"
    });
    const command = db.calls.find(call => call.sql.includes("rinovyx_record_delivery_notice"));
    expect(command?.values).toEqual([orderId, "delivery-notice-key-0001"]);
    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.recordDeliveryNotice(tx, principal, orderId, "short")
    )).rejects.toThrow("Delivery notice idempotency key is invalid.");
    expect(db.calls.filter(call => call.sql.includes("rinovyx_record_delivery_notice"))).toHaveLength(1);
    await core.stop();
    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.recordDeliveryNotice(tx, principal, orderId, "delivery-notice-key-0002")
    )).rejects.toBeInstanceOf(RinovyxOrderFulfillmentCapabilityUnavailableError);
  });

  it("rejects missing and unconfirmed orders without writing fulfillment events", async () => {
    const core = new CoreEngine();
    const inventory = createRinovyxOrderInventoryCapability();
    const stateTransition = createRinovyxOrderStateTransitionCapability();
    const capability = createRinovyxOrderFulfillmentCapability(stateTransition.port);
    registerModules(core, inventory, stateTransition, capability);
    await core.initialize();
    await core.start();

    const missingDb = database("confirmed", "not_started", false);
    const missing = await withTenantTransaction(missingDb.pool, principal, "tenant-a", tx =>
      capability.port.advanceFulfillment(tx, principal, orderId, null)
    );
    expect(missing).toEqual({ status: "not_found" });
    expect(missingDb.calls.some(call => call.sql.includes("UPDATE orders"))).toBe(false);
    expect(missingDb.calls.some(call => call.sql.includes("INSERT INTO rinovyx_order_fulfillment_events"))).toBe(false);

    const unconfirmedDb = database("draft");
    const unconfirmed = await withTenantTransaction(unconfirmedDb.pool, principal, "tenant-a", tx =>
      capability.port.advanceFulfillment(tx, principal, orderId, null)
    );
    expect(unconfirmed).toEqual({ status: "order_not_confirmed" });
    expect(unconfirmedDb.calls.some(call => call.sql.includes("UPDATE orders"))).toBe(false);
    expect(unconfirmedDb.calls.some(call => call.sql.includes("INSERT INTO rinovyx_order_fulfillment_events"))).toBe(false);
    await core.stop();
  });

  it("preserves timestamps when the database reports an already-recorded delivery notice", async () => {
    const core = new CoreEngine();
    const inventory = createRinovyxOrderInventoryCapability();
    const stateTransition = createRinovyxOrderStateTransitionCapability();
    const capability = createRinovyxOrderFulfillmentCapability(stateTransition.port);
    registerModules(core, inventory, stateTransition, capability);
    await core.initialize();
    await core.start();
    const db = database("confirmed", "dispatched", true, {
      status: "notice_already_recorded",
      replayed: true,
      noticeAt: "2026-12-20T18:00:00.000Z",
      deadlineAt: "2026-12-20T20:00:00.000Z"
    });
    const result = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.recordDeliveryNotice(tx, principal, orderId, "delivery-notice-key-0002")
    );
    expect(result).toEqual({
      status: "notice_already_recorded",
      replayed: true,
      noticeAt: "2026-12-20T18:00:00.000Z",
      deadlineAt: "2026-12-20T20:00:00.000Z"
    });
    await core.stop();
  });

  it("fails closed when the delivery-notice database result has an invalid shape", async () => {
    const core = new CoreEngine();
    const inventory = createRinovyxOrderInventoryCapability();
    const stateTransition = createRinovyxOrderStateTransitionCapability();
    const capability = createRinovyxOrderFulfillmentCapability(stateTransition.port);
    registerModules(core, inventory, stateTransition, capability);
    await core.initialize();
    await core.start();

    const malformedResults: unknown[] = [
      { status: "awaiting_buyer", replayed: "yes" },
      { status: "awaiting_buyer", noticeAt: "not-a-date" },
      { status: "not_found", deadlineAt: "2026-12-20T20:00:00.000Z" },
      { status: "not_found", unexpected: true },
      null
    ];
    for (const malformed of malformedResults) {
      const db = database("confirmed", "not_started", true, malformed);
      const result = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
        capability.port.recordDeliveryNotice(tx, principal, orderId, "delivery-notice-key-0001")
      );
      expect(result).toEqual({ status: "unavailable" });
    }
    await core.stop();
  });

  it("rejects malformed order IDs and notes before querying order data", async () => {
    const core = new CoreEngine();
    const inventory = createRinovyxOrderInventoryCapability();
    const stateTransition = createRinovyxOrderStateTransitionCapability();
    const capability = createRinovyxOrderFulfillmentCapability(stateTransition.port);
    registerModules(core, inventory, stateTransition, capability);
    await core.initialize();
    await core.start();
    const db = database();

    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.advanceFulfillment(tx, principal, "not-a-uuid", null)
    )).rejects.toThrow("orderId must be a UUID.");
    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.advanceFulfillment(tx, principal, orderId, "unsafe\n")
    )).rejects.toThrow("Fulfillment note is invalid.");
    expect(db.calls.some(call => call.sql.includes("FROM orders") && call.sql.includes("FOR UPDATE"))).toBe(false);
    await core.stop();
  });
});
