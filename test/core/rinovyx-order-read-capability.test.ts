import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import {
  createRinovyxOrderReadCapability,
  RinovyxOrderReadCapabilityUnavailableError
} from "../../src/core/rinovyx-order-read-capability.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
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
  subject: "order-read-capability-test",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId: "tenant-a"
});
const orderId = "00000000-0000-4000-8000-000000000050";

function database() {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let releaseCount = 0;
  const order = {
    order_id: orderId,
    customer_id: "00000000-0000-4000-8000-000000000021",
    status: "confirmed" as const,
    fulfillment_status: "not_started" as const,
    order_origin: "rinovyx_platform",
    acquisition_class_snapshot: "rinovyx_platform" as const,
    acquisition_channel_snapshot: "storefront",
    acquisition_actor_snapshot: "rinovyx",
    currency_code: "IRR",
    currency_minor_unit_exponent: 0,
    subtotal_minor_units: "125000",
    payable_total_minor_units: "125000",
    notes: null,
    confirmed_at: new Date("2026-12-16T08:00:00.000Z"),
    fulfilled_at: null,
    buyer_received_at: null,
    cancelled_at: null,
    created_at: new Date("2026-12-16T07:00:00.000Z"),
    updated_at: new Date("2026-12-16T08:00:00.000Z")
  };
  const item = {
    order_item_id: "00000000-0000-4000-8000-000000000051",
    product_id: "00000000-0000-4000-8000-000000000002",
    product_name_snapshot: "Handmade item",
    sku_snapshot: "HM-001",
    quantity: 1,
    unit_price_minor_units: "125000",
    line_total_minor_units: "125000",
    currency_code: "IRR",
    currency_minor_unit_exponent: 0
  };
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("rinovyx_get_storefront_buyer_contact_ciphertext")) {
        return { rows: [{
          contact: { name: "encrypted-name", phone: "encrypted-phone" }
        } as Row], rowCount: 1 };
      }
      if (sql.includes("rinovyx_get_storefront_buyer_shipping_details_ciphertext")) {
        return { rows: [{
          shipping: {
            name: "encrypted-name",
            phone: "encrypted-phone",
            address: "encrypted-address",
            postalCode: "encrypted-postal"
          }
        } as Row], rowCount: 1 };
      }
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner",
          status: "active",
          generation: 1,
          version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM orders") && sql.includes("rinovyx_order_financial_snapshots")) {
        return { rows: [order as Row], rowCount: 1 };
      }
      if (sql.includes("FROM orders")) {
        return { rows: [{
          status: "confirmed",
          fulfillment_status: "preparing"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_order_fulfillment_events")) {
        return { rows: [{
          previous_status: "not_started",
          new_status: "preparing",
          note: "Preparing order",
          occurred_at: new Date("2026-12-16T08:30:00.000Z")
        } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM order_items")) {
        return { rows: [item as Row], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() { releaseCount += 1; }
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return { calls, pool, get releaseCount() { return releaseCount; } };
}

function registerModules(core: CoreEngine, capability: ReturnType<typeof createRinovyxOrderReadCapability>) {
  core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
  const readinessPool = { async query() { return { rows: [{ present: true }], rowCount: 1 }; } };
  for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) core.register(module);
  core.register(capability.module);
}

describe("RINOVYX Core order-read capability", () => {
  it("reads an order and its item snapshots through one live authorized tenant transaction", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderReadCapability();
    registerModules(core, capability);
    const db = database();

    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readOrder(tx, principal, orderId)
    )).rejects.toBeInstanceOf(RinovyxOrderReadCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const detail = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readOrder(tx, principal, orderId)
    );

    expect(detail?.order).toMatchObject({ order_id: orderId, status: "confirmed", subtotal_minor_units: "125000" });
    expect(detail?.items).toHaveLength(1);
    expect(detail?.items[0]).toMatchObject({ product_name_snapshot: "Handmade item", quantity: 1 });
    const orderQuery = db.calls.find(call => call.sql.includes("FROM orders"));
    const itemQuery = db.calls.find(call => call.sql.includes("FROM order_items"));
    expect(orderQuery?.values).toEqual(["tenant-a", orderId]);
    expect(itemQuery?.values).toEqual(["tenant-a", orderId]);
    expect(db.calls.some(call => /buyer_contact|ciphertext/i.test(call.sql))).toBe(false);
    expect(db.releaseCount).toBe(2);

    await core.stop();
    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readOrder(tx, principal, orderId)
    )).rejects.toBeInstanceOf(RinovyxOrderReadCapabilityUnavailableError);
  });

  it("lists only tenant-scoped orders with an optional validated status and a stable 100-row bound", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderReadCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();

    const rows = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readOrders(tx, principal, "confirmed")
    );

    expect(rows).toHaveLength(1);
    const query = db.calls.find(call => call.sql.includes("FROM orders"));
    expect(query?.values).toEqual(["tenant-a", "confirmed"]);
    expect(query?.sql).toContain("ORDER BY orders.created_at DESC, orders.order_id DESC");
    expect(query?.sql).toContain("LIMIT 100");
    expect(db.releaseCount).toBe(1);

    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readOrders(tx, principal, "paid" as never)
    )).rejects.toThrow("Order status is invalid.");
    expect(db.releaseCount).toBe(2);
    await core.stop();
  });

  it("reads provenance-gated buyer contact ciphertext through Core", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderReadCapability();
    registerModules(core, capability);
    const db = database();

    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readBuyerContact(tx, principal, orderId)
    )).rejects.toBeInstanceOf(RinovyxOrderReadCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const contact = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readBuyerContact(tx, principal, orderId)
    );

    expect(contact).toEqual({ name: "encrypted-name", phone: "encrypted-phone" });
    const query = db.calls.find(call => call.sql.includes("rinovyx_get_storefront_buyer_contact_ciphertext"));
    expect(query?.values).toEqual(["tenant-a", orderId]);
    expect(db.calls.some(call => call.sql.includes("FROM rinovyx_private_buyer_contacts"))).toBe(false);
    expect(db.releaseCount).toBe(2);

    await core.stop();
    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readBuyerContact(tx, principal, orderId)
    )).rejects.toBeInstanceOf(RinovyxOrderReadCapabilityUnavailableError);
  });

  it("reads consented shipping ciphertext through Core without widening the contact payload", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderReadCapability();
    registerModules(core, capability);
    const db = database();

    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readBuyerShippingDetails(tx, principal, orderId)
    )).rejects.toBeInstanceOf(RinovyxOrderReadCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const shipping = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readBuyerShippingDetails(tx, principal, orderId)
    );

    expect(shipping).toEqual({
      name: "encrypted-name",
      phone: "encrypted-phone",
      address: "encrypted-address",
      postalCode: "encrypted-postal"
    });
    const query = db.calls.find(call => call.sql.includes("rinovyx_get_storefront_buyer_shipping_details_ciphertext"));
    expect(query?.values).toEqual(["tenant-a", orderId]);
    expect(db.calls.some(call => call.sql.includes("FROM rinovyx_private_buyer_contacts"))).toBe(false);
    expect(db.releaseCount).toBe(2);

    await core.stop();
    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readBuyerShippingDetails(tx, principal, orderId)
    )).rejects.toBeInstanceOf(RinovyxOrderReadCapabilityUnavailableError);
  });

  it("reads fulfillment state and append-only history using the same authorized tenant transaction", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderReadCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();

    const result = await withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readFulfillment(tx, principal, orderId)
    );

    expect(result?.current).toEqual({ status: "confirmed", fulfillment_status: "preparing" });
    expect(result?.events).toMatchObject([{
      previous_status: "not_started",
      new_status: "preparing",
      note: "Preparing order"
    }]);
    const orderQuery = db.calls.find(call => call.sql.includes("FROM orders"));
    const historyQuery = db.calls.find(call => call.sql.includes("FROM rinovyx_order_fulfillment_events"));
    expect(orderQuery?.values).toEqual(["tenant-a", orderId]);
    expect(historyQuery?.values).toEqual(["tenant-a", orderId]);
    expect(db.releaseCount).toBe(1);

    await core.stop();
  });

  it("rejects malformed order identifiers before issuing tenant data queries", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxOrderReadCapability();
    registerModules(core, capability);
    await core.initialize();
    await core.start();
    const db = database();

    await expect(withTenantTransaction(db.pool, principal, "tenant-a", tx =>
      capability.port.readOrder(tx, principal, "not-a-uuid")
    )).rejects.toThrow("orderId must be a UUID.");
    expect(db.calls.some(call => call.sql.includes("FROM orders"))).toBe(false);
    await core.stop();
  });
});
