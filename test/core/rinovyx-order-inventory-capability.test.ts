import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import {
  createRinovyxOrderInventoryCapability,
  RinovyxOrderInventoryCapabilityUnavailableError
} from "../../src/core/rinovyx-order-inventory-capability.js";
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
const productId = "00000000-0000-4000-8000-000000000002";
const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "order-inventory-capability-test",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId
});

function database(options: {
  orderStatus?: string;
  fulfillmentStatus?: "not_started" | "preparing" | "dispatched" | "completed";
  lines?: Array<{ product_id: string; quantity: number }>;
  products?: Array<{
    product_id: string; stock_quantity: number | null;
    availability_status: "active" | "out_of_stock" | "inactive";
    archived_at: Date | string | null;
  }>;
  reservations?: Array<{ product_id: string; quantity: number }>;
} = {}) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let releaseCount = 0;
  const reservationRows = (options.reservations ?? []).map(row => ({ ...row }));
  const stock = new Map((options.products ?? [{
    product_id: productId, stock_quantity: 7,
    availability_status: "active" as const, archived_at: null
  }]).map(product => [product.product_id, { ...product }]));
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner", status: "active", generation: 1, version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
        return { rows: options.orderStatus === "missing" ? [] : [{
          status: options.orderStatus ?? "draft",
          fulfillment_status: options.fulfillmentStatus ?? "not_started"
        } as Row], rowCount: options.orderStatus === "missing" ? 0 : 1 };
      }
      if (sql.includes("FROM order_items")) {
        const lines = options.lines ?? [{ product_id: productId, quantity: 5 }];
        return { rows: lines as unknown as Row[], rowCount: lines.length };
      }
      if (sql.includes("FROM rinovyx_order_stock_reservations") && sql.includes("FOR UPDATE")) {
        return { rows: reservationRows as unknown as Row[], rowCount: reservationRows.length };
      }
      if (sql.includes("FROM products") && sql.includes("FOR UPDATE")) {
        const ids = values?.[1] as string[];
        return { rows: ids.flatMap(id => stock.has(id) ? [stock.get(id)! as unknown as Row] : []), rowCount: ids.length };
      }
      if (/UPDATE products\s+SET stock_quantity/.test(sql)) {
        const [quantity, status, , id] = values ?? [];
        const product = stock.get(String(id));
        if (product) {
          product.stock_quantity = quantity as number;
          product.availability_status = status as "active" | "out_of_stock" | "inactive";
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("UPDATE rinovyx_order_stock_reservations")) {
        reservationRows.splice(0, reservationRows.length);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() { releaseCount += 1; }
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return { calls, pool, stock, get releaseCount() { return releaseCount; } };
}

function registerModules(core: CoreEngine, capability: ReturnType<typeof createRinovyxOrderInventoryCapability>) {
  core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
  const readinessPool = { async query() { return { rows: [{ present: true }], rowCount: 1 }; } };
  for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) core.register(module);
  core.register(capability.module);
}

describe("RINOVYX Core order-inventory capability", () => {
  it("reserves tracked stock once per product using the live tenant transaction", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    registerModules(core, capability);
    const db = database({
      lines: [
        { product_id: productId, quantity: 2 },
        { product_id: productId, quantity: 3 }
      ]
    });
    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.reserveOrderInventory(tx, principal, orderId)
    )).rejects.toBeInstanceOf(RinovyxOrderInventoryCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const result = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.reserveOrderInventory(tx, principal, orderId)
    );

    expect(result).toBe("reserved");
    expect(db.stock.get(productId)?.stock_quantity).toBe(2);
    expect(db.calls.filter(call => call.sql.includes("INSERT INTO rinovyx_inventory_events"))).toHaveLength(1);
    expect(db.calls.filter(call => call.sql.includes("INSERT INTO rinovyx_order_stock_reservations"))).toHaveLength(1);
    const reservation = db.calls.find(call => call.sql.includes("INSERT INTO rinovyx_order_stock_reservations"));
    expect(reservation?.values?.[4]).toBe(5);
    expect(db.calls.some(call => /financial_snapshot|financial_item_allocations/.test(call.sql))).toBe(false);
    expect(db.releaseCount).toBe(2);

    await core.stop();
    await expect(withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.reserveOrderInventory(tx, principal, orderId)
    )).rejects.toBeInstanceOf(RinovyxOrderInventoryCapabilityUnavailableError);
  });

  it("releases a tracked reservation once and restores stock atomically", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();

    const db = database({
      orderStatus: "confirmed",
      products: [{
        product_id: productId, stock_quantity: 2,
        availability_status: "active", archived_at: null
      }],
      reservations: [{ product_id: productId, quantity: 5 }]
    });
    const first = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.releaseOrderInventory(tx, principal, orderId)
    );
    const second = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.releaseOrderInventory(tx, principal, orderId)
    );

    expect(first).toBe("released");
    expect(second).toBe("released");
    expect(db.stock.get(productId)?.stock_quantity).toBe(7);
    expect(db.calls.filter(call => call.sql.includes("INSERT INTO rinovyx_inventory_events") &&
      call.sql.includes("'order_release'"))).toHaveLength(1);
    expect(db.calls.filter(call => call.sql.includes("UPDATE rinovyx_order_stock_reservations"))).toHaveLength(1);
    await core.stop();
  });

  it("preserves a seller-disabled product status when releasing reserved stock", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();

    const db = database({
      orderStatus: "confirmed",
      products: [{
        product_id: productId, stock_quantity: 2,
        availability_status: "inactive", archived_at: null
      }],
      reservations: [{ product_id: productId, quantity: 5 }]
    });
    const result = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.releaseOrderInventory(tx, principal, orderId)
    );

    expect(result).toBe("released");
    expect(db.stock.get(productId)?.stock_quantity).toBe(7);
    expect(db.stock.get(productId)?.availability_status).toBe("inactive");
    await core.stop();
  });

  it("releases legacy reservations without inventing a stock balance when tracking was previously disabled", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();

    const db = database({
      orderStatus: "confirmed",
      products: [{
        product_id: productId, stock_quantity: null,
        availability_status: "active", archived_at: null
      }],
      reservations: [{ product_id: productId, quantity: 5 }]
    });
    const result = await withTenantTransaction(db.pool, principal, tenantId, tx =>
      capability.port.releaseOrderInventory(tx, principal, orderId)
    );

    expect(result).toBe("released");
    expect(db.stock.get(productId)?.stock_quantity).toBeNull();
    expect(db.calls.some(call => call.sql.includes("UPDATE products"))).toBe(false);
    expect(db.calls.some(call => call.sql.includes("INSERT INTO rinovyx_inventory_events"))).toBe(false);
    expect(db.calls.filter(call => call.sql.includes("UPDATE rinovyx_order_stock_reservations"))).toHaveLength(1);
    await core.stop();
  });

  it("does not release inventory for a missing or non-cancellable order", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();

    const missing = database({ orderStatus: "missing", reservations: [{ product_id: productId, quantity: 1 }] });
    expect(await withTenantTransaction(missing.pool, principal, tenantId, tx =>
      capability.port.releaseOrderInventory(tx, principal, orderId)
    )).toBe("not_found");
    expect(missing.calls.some(call => call.sql.includes("FROM rinovyx_order_stock_reservations"))).toBe(false);

    const fulfilled = database({ orderStatus: "fulfilled", fulfillmentStatus: "completed", reservations: [{ product_id: productId, quantity: 1 }] });
    expect(await withTenantTransaction(fulfilled.pool, principal, tenantId, tx =>
      capability.port.releaseOrderInventory(tx, principal, orderId)
    )).toBe("not_cancellable");
    expect(fulfilled.calls.some(call => call.sql.includes("FROM rinovyx_order_stock_reservations"))).toBe(false);

    const dispatched = database({
      orderStatus: "confirmed",
      fulfillmentStatus: "dispatched",
      reservations: [{ product_id: productId, quantity: 1 }]
    });
    expect(await withTenantTransaction(dispatched.pool, principal, tenantId, tx =>
      capability.port.releaseOrderInventory(tx, principal, orderId)
    )).toBe("not_cancellable");
    expect(dispatched.calls.some(call => call.sql.includes("FROM rinovyx_order_stock_reservations"))).toBe(false);
    await core.stop();
  });

  it("aborts inventory release when a reserved product is missing or restoration would overflow", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();

    const missingProduct = database({
      orderStatus: "confirmed",
      products: [],
      reservations: [{ product_id: productId, quantity: 1 }]
    });
    await expect(withTenantTransaction(missingProduct.pool, principal, tenantId, tx =>
      capability.port.releaseOrderInventory(tx, principal, orderId)
    )).rejects.toThrow("A reserved inventory product is missing");
    expect(missingProduct.calls.some(call => call.sql.includes("UPDATE products"))).toBe(false);
    expect(missingProduct.calls.some(call => call.sql.includes("INSERT INTO rinovyx_inventory_events"))).toBe(false);
    expect(missingProduct.calls.some(call => call.sql.includes("UPDATE rinovyx_order_stock_reservations"))).toBe(false);

    const overflow = database({
      orderStatus: "confirmed",
      products: [{
        product_id: productId, stock_quantity: 2147483647,
        availability_status: "active", archived_at: null
      }],
      reservations: [{ product_id: productId, quantity: 1 }]
    });
    await expect(withTenantTransaction(overflow.pool, principal, tenantId, tx =>
      capability.port.releaseOrderInventory(tx, principal, orderId)
    )).rejects.toThrow(RangeError);
    expect(overflow.calls.some(call => call.sql.includes("UPDATE products"))).toBe(false);
    expect(overflow.calls.some(call => call.sql.includes("INSERT INTO rinovyx_inventory_events"))).toBe(false);
    expect(overflow.calls.some(call => call.sql.includes("UPDATE rinovyx_order_stock_reservations"))).toBe(false);

    await core.stop();
  });

  it("does not mutate stock when a product is unavailable or stock is insufficient", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();

    const insufficient = database({ products: [{
      product_id: productId, stock_quantity: 4,
      availability_status: "active", archived_at: null
    }] });
    const insufficientResult = await withTenantTransaction(insufficient.pool, principal, tenantId, tx =>
      capability.port.reserveOrderInventory(tx, principal, orderId)
    );
    expect(insufficientResult).toBe("insufficient_stock");
    expect(insufficient.calls.some(call => call.sql.includes("UPDATE products"))).toBe(false);
    expect(insufficient.calls.some(call => call.sql.includes("INSERT INTO rinovyx_order_stock_reservations"))).toBe(false);

    const unavailable = database({ products: [{
      product_id: productId, stock_quantity: 7,
      availability_status: "inactive", archived_at: null
    }] });
    const unavailableResult = await withTenantTransaction(unavailable.pool, principal, tenantId, tx =>
      capability.port.reserveOrderInventory(tx, principal, orderId)
    );
    expect(unavailableResult).toBe("inventory_unavailable");
    expect(unavailable.calls.some(call => call.sql.includes("UPDATE products"))).toBe(false);
    expect(unavailable.calls.some(call => call.sql.includes("INSERT INTO rinovyx_inventory_events"))).toBe(false);
    await core.stop();
  });

  it("keeps untracked stock unlimited and rejects non-draft or empty orders", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderInventoryCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();

    const untracked = database({ products: [{
      product_id: productId, stock_quantity: null,
      availability_status: "active", archived_at: null
    }] });
    const untrackedResult = await withTenantTransaction(untracked.pool, principal, tenantId, tx =>
      capability.port.reserveOrderInventory(tx, principal, orderId)
    );
    expect(untrackedResult).toBe("reserved");
    expect(untracked.calls.some(call => call.sql.includes("INSERT INTO rinovyx_order_stock_reservations"))).toBe(false);

    const notDraft = database({ orderStatus: "confirmed" });
    expect(await withTenantTransaction(notDraft.pool, principal, tenantId, tx =>
      capability.port.reserveOrderInventory(tx, principal, orderId)
    )).toBe("not_draft");

    const empty = database({ lines: [] });
    expect(await withTenantTransaction(empty.pool, principal, tenantId, tx =>
      capability.port.reserveOrderInventory(tx, principal, orderId)
    )).toBe("empty");

    const missing = database({ orderStatus: "missing" });
    expect(await withTenantTransaction(missing.pool, principal, tenantId, tx =>
      capability.port.reserveOrderInventory(tx, principal, orderId)
    )).toBe("not_found");
    await core.stop();
  });
});
