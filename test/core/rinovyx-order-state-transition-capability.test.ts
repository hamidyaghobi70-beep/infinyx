import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import { createRinovyxOrderInventoryCapability } from "../../src/core/rinovyx-order-inventory-capability.js";
import {
  createRinovyxOrderStateTransitionCapability,
  RinovyxOrderStateTransitionCapabilityUnavailableError
} from "../../src/core/rinovyx-order-state-transition-capability.js";
import { createTestPrincipal } from "../security/test-principal.js";
import {
  withTenantTransaction,
  type SqlQueryResult,
  type TenantSqlClient,
  type TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";

const tenantId = "tenant-a";
const orderId = "00000000-0000-4000-8000-000000000050";
const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "order-state-transition-capability-test",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId
});

function database(initial: {
  status: "draft" | "confirmed" | "fulfilled" | "cancelled";
  fulfillmentStatus?: "not_started" | "preparing" | "dispatched" | "completed";
  found?: boolean;
}) {
  const calls: string[] = [];
  const state = {
    status: initial.status,
    fulfillmentStatus: initial.fulfillmentStatus ?? "not_started"
  };
  const client: TenantSqlClient = {
    async query<Row>(sql: string): Promise<SqlQueryResult<Row>> {
      calls.push(sql);
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner", status: "active", generation: 1, version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("SELECT status, fulfillment_status") && sql.includes("FROM orders")) {
        return initial.found === false
          ? { rows: [], rowCount: 0 }
          : { rows: [{ status: state.status, fulfillment_status: state.fulfillmentStatus } as Row], rowCount: 1 };
      }
      if (sql.includes("UPDATE orders SET status = 'confirmed'")) state.status = "confirmed";
      if (sql.includes("UPDATE orders SET status = 'fulfilled'")) {
        state.status = "fulfilled";
        state.fulfillmentStatus = "completed";
      }
      if (sql.includes("UPDATE orders SET status = 'cancelled'")) state.status = "cancelled";
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return { pool, calls, get status() { return state.status; }, get fulfillmentStatus() { return state.fulfillmentStatus; } };
}

async function startCapability() {
  const core = new CoreEngine();
  const inventory = createRinovyxOrderInventoryCapability();
  const transition = createRinovyxOrderStateTransitionCapability();
  core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
  const readinessPool = {
    async query() { return { rows: [{ present: true }], rowCount: 1 }; }
  };
  for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) {
    core.register(module);
  }
  core.register(inventory.module);
  core.register(transition.module);
  await core.initialize();
  await core.start();
  return { core, transition };
}

describe("RINOVYX Core order state transition capability", () => {
  it("fails closed outside the running Core lifecycle", async () => {
    const core = new CoreEngine();
    const inventory = createRinovyxOrderInventoryCapability();
    const transition = createRinovyxOrderStateTransitionCapability();
    core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
    const readinessPool = {
      async query() { return { rows: [{ present: true }], rowCount: 1 }; }
    };
    for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) {
      core.register(module);
    }
    core.register(inventory.module);
    core.register(transition.module);
    const db = database({ status: "draft" });
    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "confirm")
    )).rejects.toBeInstanceOf(RinovyxOrderStateTransitionCapabilityUnavailableError);
  });

  it("confirms a draft order once and rejects an invalid repeated confirmation", async () => {
    const { core, transition } = await startCapability();
    const db = database({ status: "draft" });
    const first = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "confirm")
    );
    const second = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "confirm")
    );
    expect(first).toBe("updated");
    expect(second).toBe("not_transitionable");
    expect(db.status).toBe("confirmed");
    expect(db.calls.filter(sql => sql.includes("UPDATE orders SET status = 'confirmed'"))).toHaveLength(1);
    await core.stop();
  });

  it("atomically completes a dispatched order and treats a completed replay idempotently", async () => {
    const { core, transition } = await startCapability();
    const incomplete = database({ status: "confirmed", fulfillmentStatus: "preparing" });
    expect(await withTenantTransaction(incomplete.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "fulfill")
    )).toBe("not_transitionable");
    expect(incomplete.status).toBe("confirmed");

    const complete = database({ status: "confirmed", fulfillmentStatus: "dispatched" });
    expect(await withTenantTransaction(complete.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "fulfill", "Package handed to carrier")
    )).toBe("updated");
    expect(await withTenantTransaction(complete.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "fulfill")
    )).toBe("updated");
    expect(complete.status).toBe("fulfilled");
    expect(complete.fulfillmentStatus).toBe("completed");
    expect(complete.calls.filter(sql => sql.includes("UPDATE orders SET status = 'fulfilled'"))).toHaveLength(1);
    expect(complete.calls.filter(sql => sql.includes("INSERT INTO rinovyx_order_fulfillment_events"))).toHaveLength(1);
    await core.stop();
  });

  it("cancels only draft or confirmed orders and never reopens a terminal order", async () => {
    const { core, transition } = await startCapability();
    const confirmed = database({ status: "confirmed" });
    expect(await withTenantTransaction(confirmed.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "cancel")
    )).toBe("updated");
    expect(confirmed.status).toBe("cancelled");

    const dispatched = database({ status: "confirmed", fulfillmentStatus: "dispatched" });
    expect(await withTenantTransaction(dispatched.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "cancel")
    )).toBe("not_transitionable");
    expect(dispatched.status).toBe("confirmed");
    expect(dispatched.calls.some(sql => sql.includes("UPDATE orders SET status = 'cancelled'"))).toBe(false);

    const fulfilled = database({ status: "fulfilled", fulfillmentStatus: "completed" });
    expect(await withTenantTransaction(fulfilled.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "cancel")
    )).toBe("not_transitionable");
    expect(fulfilled.status).toBe("fulfilled");
    await core.stop();
  });

  it("returns not_found without attempting a write when the tenant-scoped order does not exist", async () => {
    const { core, transition } = await startCapability();
    const db = database({ status: "draft", found: false });
    const result = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "confirm")
    );
    expect(result).toBe("not_found");
    expect(db.calls.some(sql => sql.startsWith("UPDATE orders"))).toBe(false);
    await core.stop();
  });

  it("rejects malformed order identifiers before issuing an order query", async () => {
    const { core, transition } = await startCapability();
    const db = database({ status: "draft" });
    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, "not-a-uuid", "confirm")
    )).rejects.toThrow("orderId must be a UUID.");
    expect(db.calls.some(sql => sql.includes("FROM orders"))).toBe(false);
    await core.stop();
  });

  it("fails closed after the Core lifecycle stops", async () => {
    const { core, transition } = await startCapability();
    await core.stop();
    const db = database({ status: "draft" });
    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "confirm")
    )).rejects.toBeInstanceOf(RinovyxOrderStateTransitionCapabilityUnavailableError);
    expect(db.calls.some(sql => sql.includes("FROM orders"))).toBe(false);
  });


  it("rejects a different authenticated principal before reading the tenant order", async () => {
    const { core, transition } = await startCapability();
    const db = database({ status: "draft" });
    const otherPrincipal = await createTestPrincipal({
      issuer: "https://identity.infinyx.test",
      audience: "infinyx-api",
      subject: "different-order-state-transition-principal",
      userId: "10000000-0000-4000-8000-000000000002",
      tenantId
    });
    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, otherPrincipal, orderId, "confirm")
    )).rejects.toThrow("Tenant authorization failed.");
    expect(db.calls.some(sql => sql.includes("FROM orders"))).toBe(false);
    await core.stop();
  });

  it("rejects an unsupported transition value before reading the order", async () => {
    const { core, transition } = await startCapability();
    const db = database({ status: "draft" });
    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "reopen" as never)
    )).rejects.toThrow("Order state transition is invalid.");
    expect(db.calls.some(sql => sql.includes("FROM orders"))).toBe(false);
    await core.stop();
  });

  it("locks and scopes every order lookup to the active transaction tenant", async () => {
    const { core, transition } = await startCapability();
    const db = database({ status: "draft" });
    await withTenantTransaction(db.pool, principal, tenantId, tx =>
      transition.port.transitionOrder(tx, principal, orderId, "confirm")
    );
    const lookup = db.calls.find(sql => sql.includes("SELECT status, fulfillment_status"));
    expect(lookup).toContain("WHERE tenant_id = $1 AND order_id = $2::uuid");
    expect(lookup).toContain("FOR UPDATE");
    await core.stop();
  });

  it("validates confirmation preflight in Core and preserves storefront acknowledgement", async () => {
    const { core, transition } = await startCapability();
    const makePool = (found: boolean, status: string, origin: string | null, hasItems: boolean): TenantSqlPool => {
      const client: TenantSqlClient = {
        async query<Row>(sql: string): Promise<SqlQueryResult<Row>> {
          if (sql.includes("infinyx_get_current_tenant_membership")) return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010", role: "owner", status: "active", generation: 1, version: "1"
          } as Row], rowCount: 1 };
          if (sql.includes("FROM orders") && sql.includes("order_origin")) return found
            ? { rows: [{ status, order_origin: origin } as Row], rowCount: 1 } : { rows: [], rowCount: 0 };
          if (sql.includes("FROM order_items")) return { rows: hasItems ? [{ present: true } as Row] : [], rowCount: hasItems ? 1 : 0 };
          return { rows: [], rowCount: 1 };
        }, release() {}
      };
      return { async connect() { return client; } };
    };
    const run = (pool: TenantSqlPool, acknowledged: boolean) => withTenantTransaction(pool, principal, tenantId, tx =>
      transition.port.validateOrderConfirmation(tx, principal, orderId, acknowledged)
    );
    expect(await run(makePool(false, "draft", "storefront", true), true)).toBe("not_found");
    expect(await run(makePool(true, "confirmed", "storefront", true), true)).toBe("not_draft");
    expect(await run(makePool(true, "draft", "storefront", true), false)).toBe("financial_scope_ack_required");
    expect(await run(makePool(true, "draft", "storefront", false), true)).toBe("empty");
    expect(await run(makePool(true, "draft", "storefront", true), true)).toBe("ready");
    expect(await run(makePool(true, "draft", "merchant_panel", true), false)).toBe("ready");
    await core.stop();
  });

  it("creates an immutable tenant-bound financial snapshot through Core", async () => {
    const { core, transition } = await startCapability();
    const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
    const client: TenantSqlClient = {
      async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
        calls.push({ sql, values });
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner", status: "active", generation: 1, version: "1"
          } as Row], rowCount: 1 };
        }
        if (sql.includes("FROM orders") && sql.includes("order_origin")) {
          return { rows: [{
            status: "draft", order_origin: "storefront",
            subtotal_minor_units: "250000", total_minor_units: "250000",
            currency_code: "IRR", currency_minor_unit_exponent: 0
          } as Row], rowCount: 1 };
        }
        if (sql.includes("FROM order_items") && sql.includes("ORDER BY order_item_id")) {
          return { rows: [{
            order_item_id: "00000000-0000-4000-8000-000000000060",
            line_total_minor_units: "250000"
          } as Row], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() {}
    };
    const pool: TenantSqlPool = { async connect() { return client; } };
    const snapshotId = "00000000-0000-4000-8000-000000000070";

    const result = await withTenantTransaction(pool, principal, tenantId, tx =>
      transition.port.createFinancialSnapshot(tx, principal, orderId, snapshotId)
    );

    expect(result).toBe("created");
    const allocationIndex = calls.findIndex(call => call.sql.includes("INSERT INTO rinovyx_order_financial_item_allocations"));
    const snapshotIndex = calls.findIndex(call => call.sql.includes("INSERT INTO rinovyx_order_financial_snapshots"));
    expect(allocationIndex).toBeGreaterThan(-1);
    expect(snapshotIndex).toBeGreaterThan(allocationIndex);
    expect(calls[allocationIndex]!.values).toEqual([
      expect.any(String), tenantId, orderId, snapshotId,
      "00000000-0000-4000-8000-000000000060", "250000", "IRR", 0
    ]);
    expect(calls[snapshotIndex]!.values).toEqual([
      snapshotId, tenantId, orderId, "IRR", 0, "250000", "250000"
    ]);
    expect(calls.every(call => !call.sql.includes("tenant_id = $1") || call.values?.[0] === tenantId ||
      call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    await core.stop();
  });

  it("does not write a financial snapshot for a missing, non-draft, or empty order", async () => {
    const { core, transition } = await startCapability();
    const makePool = (status: string, found: boolean, hasItems: boolean): TenantSqlPool => {
      const client: TenantSqlClient = {
        async query<Row>(sql: string): Promise<SqlQueryResult<Row>> {
          if (sql.includes("infinyx_get_current_tenant_membership")) {
            return { rows: [{
              membership_id: "00000000-0000-4000-8000-000000000010",
              role: "owner", status: "active", generation: 1, version: "1"
            } as Row], rowCount: 1 };
          }
          if (sql.includes("FROM orders") && sql.includes("order_origin")) {
            return found ? { rows: [{
              status, order_origin: "merchant_panel", subtotal_minor_units: "1",
              total_minor_units: "1", currency_code: "IRR", currency_minor_unit_exponent: 0
            } as Row], rowCount: 1 } : { rows: [], rowCount: 0 };
          }
          if (sql.includes("FROM order_items")) {
            return { rows: hasItems ? [{
              order_item_id: "00000000-0000-4000-8000-000000000060",
              line_total_minor_units: "1"
            } as Row] : [], rowCount: hasItems ? 1 : 0 };
          }
          return { rows: [], rowCount: 1 };
        },
        release() {}
      };
      return { async connect() { return client; } };
    };
    const snapshotId = "00000000-0000-4000-8000-000000000070";
    expect(await withTenantTransaction(makePool("draft", false, false), principal, tenantId, tx =>
      transition.port.createFinancialSnapshot(tx, principal, orderId, snapshotId)
    )).toBe("not_found");
    expect(await withTenantTransaction(makePool("confirmed", true, true), principal, tenantId, tx =>
      transition.port.createFinancialSnapshot(tx, principal, orderId, snapshotId)
    )).toBe("not_draft");
    expect(await withTenantTransaction(makePool("draft", true, false), principal, tenantId, tx =>
      transition.port.createFinancialSnapshot(tx, principal, orderId, snapshotId)
    )).toBe("empty");
    await core.stop();
  });


});