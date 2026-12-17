import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import {
  createRinovyxOrderDraftCapability,
  RinovyxOrderDraftCapabilityUnavailableError
} from "../../src/core/rinovyx-order-draft-capability.js";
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
const customerId = "00000000-0000-4000-8000-000000000021";
const productId = "00000000-0000-4000-8000-000000000002";
const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "order-draft-capability-test",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId
});

function database(currencyExponent = 0, productAvailable = true) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let releaseCount = 0;
  let orderStatus = "draft";
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner", status: "active", generation: 1, version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM tenants WHERE id")) {
        return { rows: [{ currency_code: "IRR", currency_minor_unit_exponent: currencyExponent } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM customers") && sql.includes("tenant_id = $1")) {
        return { rows: [{ customer_id: customerId, campaign_id: "00000000-0000-4000-8000-000000000030" } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM products WHERE tenant_id")) {
        return {
          rows: productAvailable ? [{
            product_id: productId, name: "Handmade item", sku: "HM-001", price_minor_units: "125000"
          } as Row] : [],
          rowCount: productAvailable ? 1 : 0
        };
      }
      if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
        return { rows: [{
          order_id: orderId, customer_id: customerId,
          campaign_id: "00000000-0000-4000-8000-000000000030",
          status: orderStatus, currency_code: "IRR",
          currency_minor_unit_exponent: 0, subtotal_minor_units: "125000", notes: null
        } as Row], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() { releaseCount += 1; }
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return {
    calls, pool,
    setOrderStatus(value: string) { orderStatus = value; },
    get releaseCount() { return releaseCount; }
  };
}

function registerModules(core: CoreEngine, capability: ReturnType<typeof createRinovyxOrderDraftCapability>) {
  core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
  const readinessPool = { async query() { return { rows: [{ present: true }], rowCount: 1 }; } };
  for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) core.register(module);
  core.register(capability.module);
}

describe("RINOVYX Core order-draft capability", () => {
  it("creates a tenant-bound draft with product snapshots and no inventory reservation", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderDraftCapability();
    registerModules(core, capability);
    const db = database();
    const input = {
      customerId,
      notes: "Please wrap carefully",
      items: [{ productId, quantity: 2 }]
    };
    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.createDraftOrder(tx, principal, orderId, input)
    )).rejects.toBeInstanceOf(RinovyxOrderDraftCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const result = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.createDraftOrder(tx, principal, orderId, input)
    );

    expect(result).toBe("created");
    const insertOrder = db.calls.find(call => call.sql.includes("INSERT INTO orders"));
    const insertItem = db.calls.find(call => call.sql.includes("INSERT INTO order_items"));
    expect(insertOrder?.values).toEqual([
      orderId, tenantId, customerId, "00000000-0000-4000-8000-000000000030",
      "IRR", 0, "250000", "Please wrap carefully"
    ]);
    expect(insertItem?.values).toContain("250000");
    expect(db.calls.some(call => /rinovyx_inventory_events|rinovyx_order_stock_reservations|financial_snapshot/i.test(call.sql))).toBe(false);
    expect(db.releaseCount).toBe(2);
    await core.stop();
  });

  it("rejects currency precision outside the database-supported range before inserting an order", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderDraftCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database(4);

    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.createDraftOrder(tx, principal, orderId, {
        customerId: null,
        notes: null,
        items: [{ productId, quantity: 1 }]
      })
    )).rejects.toThrow("Store currency exponent is invalid.");

    expect(db.calls.some(call => call.sql.includes("INSERT INTO orders"))).toBe(false);
    expect(db.calls.some(call => call.sql.includes("INSERT INTO order_items"))).toBe(false);
    await core.stop();
  });

  it("rejects draft updates when the requested product is no longer active", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderDraftCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database(0, false);

    const result = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.updateDraftOrder(tx, principal, orderId, {
        items: [{ productId, quantity: 1 }]
      })
    );

    expect(result).toBe("products_unavailable");
    expect(db.calls.some(call => call.sql.includes("UPDATE orders"))).toBe(false);
    expect(db.calls.some(call => call.sql.includes("DELETE FROM order_items"))).toBe(false);
    await core.stop();
  });

  it("updates only a locked draft and atomically replaces its item snapshots", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderDraftCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();

    const result = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.updateDraftOrder(tx, principal, orderId, {
        notes: "Updated note",
        items: [{ productId, quantity: 3 }]
      })
    );

    expect(result).toBe("updated");
    expect(db.calls.some(call => call.sql.includes("FOR UPDATE"))).toBe(true);
    expect(db.calls.some(call => call.sql.includes("DELETE FROM order_items"))).toBe(true);
    expect(db.calls.some(call => call.sql.includes("UPDATE orders") && call.values?.includes("375000"))).toBe(true);
    expect(db.calls.some(call => call.sql.includes("INSERT INTO order_items") && call.values?.includes("375000"))).toBe(true);
    expect(db.calls.some(call => /rinovyx_inventory_events|rinovyx_order_stock_reservations|financial_snapshot/i.test(call.sql))).toBe(false);

    db.setOrderStatus("confirmed");
    const before = db.calls.length;
    const locked = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.updateDraftOrder(tx, principal, orderId, { notes: "Must not change" })
    );
    expect(locked).toBe("not_draft");
    expect(db.calls.slice(before).some(call => call.sql.includes("UPDATE orders"))).toBe(false);
    await core.stop();
  });
});
