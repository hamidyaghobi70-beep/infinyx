import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRinovyxOrderRouter } from "../../src/api/rinovyx-order-router.js";
import { createRinovyxOrderReadCapability, RinovyxOrderReadCapabilityUnavailableError, type RinovyxOrderReadCapabilityPort } from "../../src/core/rinovyx-order-read-capability.js";
import type { RinovyxOrderDraftCapabilityPort } from "../../src/core/rinovyx-order-draft-capability.js";
import { RinovyxOrderInventoryCapabilityUnavailableError, type RinovyxOrderInventoryCapabilityPort } from "../../src/core/rinovyx-order-inventory-capability.js";
import type { RinovyxOrderStateTransitionCapabilityPort } from "../../src/core/rinovyx-order-state-transition-capability.js";
import { encryptBuyerContact } from "../../src/security/rinovyx-buyer-contact-encryption.js";
import { createTestPrincipal } from "../security/test-principal.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const customerId = "00000000-0000-4000-8000-000000000021";
const campaignId = "00000000-0000-4000-8000-000000000030";
const productId = "00000000-0000-4000-8000-000000000002";
const userId = "00000000-0000-4000-8000-000000000001";
const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

function createOrderPool() {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM tenants WHERE id")) {
        return { rows: [{ currency_code: "IRR", currency_minor_unit_exponent: 0 }], rowCount: 1 };
      }
      if (sql.includes("FROM customers WHERE tenant_id")) {
        return { rows: [{ customer_id: customerId, campaign_id: campaignId }], rowCount: 1 };
      }
      if (sql.includes("FROM products WHERE tenant_id")) {
        return { rows: [{ product_id: productId, name: "محصول آزمایشی", sku: "SKU-1", price_minor_units: "1250000" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
        return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return {
    pool: { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) },
    calls
  };
}


function createDraftUpdatePool() {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
        return { rows: [{
          order_id: "00000000-0000-4000-8000-000000000050",
          customer_id: customerId,
          campaign_id: campaignId,
          status: "draft",
          currency_code: "IRR",
          currency_minor_unit_exponent: 0,
          subtotal_minor_units: "1250000",
          notes: null,
          confirmed_at: null,
          fulfilled_at: null,
          cancelled_at: null,
          created_at: new Date("2026-12-12T00:00:00.000Z"),
          updated_at: new Date("2026-12-12T00:00:00.000Z")
        }], rowCount: 1 };
      }
      if (sql.includes("FROM customers WHERE tenant_id")) {
        return { rows: [{ customer_id: customerId, campaign_id: campaignId }], rowCount: 1 };
      }
      if (sql.includes("FROM products WHERE tenant_id")) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return {
    pool: { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) },
    calls
  };
}

function createSellerPaymentAttestationPool() {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const receiptId = "00000000-0000-4000-8000-000000000060";
  const orderId = "00000000-0000-4000-8000-000000000050";
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "owner", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM orders") && sql.includes("FOR UPDATE OF orders")) {
        return { rows: [{
          status: "confirmed",
          total_minor_units: "1250000",
          currency_code: "IRR",
          currency_minor_unit_exponent: 0,
          financial_snapshot_id: "00000000-0000-4000-8000-000000000051",
          calculation_version: "ofg-02-v1",
          payable_total_minor_units: "1250000"
        }], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_order_payment_receipts")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("INSERT INTO rinovyx_order_payment_receipts")) {
        return { rows: [{
          receipt_id: receiptId,
          order_id: orderId,
          received_at: new Date("2026-12-13T09:00:00.000Z"),
          amount_minor_units: "1250000",
          currency_code: "IRR",
          currency_minor_unit_exponent: 0,
          idempotency_key: values[7]
        }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
        return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return {
    pool: { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) },
    calls
  };
}

async function appWithPool(
  pool: unknown, orderReadCapability?: RinovyxOrderReadCapabilityPort,
  orderDraftCapability?: RinovyxOrderDraftCapabilityPort,
  orderInventoryCapability?: RinovyxOrderInventoryCapabilityPort,
  orderStateTransitionCapability?: RinovyxOrderStateTransitionCapabilityPort
) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-order-api-test",
    userId
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxOrderRouter(
    pool as never, orderReadCapability, orderDraftCapability, orderInventoryCapability,
    orderStateTransitionCapability
  ));
  return app;
}
async function appWithPrincipal() { return appWithPool(unusedPool); }

const originalBuyerContactKey = process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
const buyerContactTestKey = Buffer.alloc(32, 0x5a).toString("base64");
const buyerContactOrderId = "00000000-0000-4000-8000-000000000050";

function createBuyerContactPool(role: string) {
  const calls: string[] = [];
  const encrypted = encryptBuyerContact({
    name: "Synthetic Buyer",
    email: "buyer@example.test",
    phone: "+989120000001",
    notes: "Delivery note",
    address: "خیابان نمونه، پلاک ۱۲",
    postalCode: "1234567890"
  });
  const client = {
    query: async (sql: string) => {
      calls.push(sql);
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000020",
          role, status: "active", generation: 1, version: "1"
        }], rowCount: 1 };
      }
      if (sql.includes("rinovyx_get_storefront_buyer_shipping_details_ciphertext")) {
        return { rows: [{ shipping: encrypted }], rowCount: 1 };
      }
      if (sql.includes("rinovyx_get_storefront_buyer_contact_ciphertext")) {
        return { rows: [{ contact: encrypted }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
        return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release: () => undefined
  };
  return {
    calls,
    pool: { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) }
  };
}

afterEach(() => {
  if (originalBuyerContactKey === undefined) delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
  else process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = originalBuyerContactKey;
});

describe("RINOVYX Order API boundary", () => {
  it("rejects unauthenticated order reads and writes", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxOrderRouter(unusedPool as never));
    const listed = await request(app).get("/store/orders").query({ tenantId: "tenant-a" });
    const created = await request(app).post("/store/orders").query({ tenantId: "tenant-a" })
      .send({ items: [{ productId, quantity: 1 }] });
    expect(listed.status).toBe(401);
    expect(created.status).toBe(401);
  });

  it("validates tenant selectors, filters, item quantities and strict request fields before DB access", async () => {
    const app = await appWithPrincipal();
    const tenant = await request(app).get("/store/orders").query({ tenantId: " " });
    const status = await request(app).get("/store/orders").query({ tenantId: "tenant-a", status: "paid" });
    const empty = await request(app).post("/store/orders").query({ tenantId: "tenant-a" }).send({ items: [] });
    const fractional = await request(app).post("/store/orders").query({ tenantId: "tenant-a" })
      .send({ items: [{ productId, quantity: 1.5 }] });
    const duplicate = await request(app).post("/store/orders").query({ tenantId: "tenant-a" })
      .send({ items: [{ productId, quantity: 1 }, { productId, quantity: 2 }] });
    const extra = await request(app).post("/store/orders").query({ tenantId: "tenant-a" })
      .send({ items: [{ productId, quantity: 1 }], paymentMethod: "card" });
    const forgedCampaign = await request(app).post("/store/orders").query({ tenantId: "tenant-a" })
      .send({ customerId, campaignId: "00000000-0000-4000-8000-000000000099", items: [{ productId, quantity: 1 }] });
    const malformed = await request(app).patch("/store/orders/not-a-uuid").query({ tenantId: "tenant-a" }).send({ notes: "x" });
    expect(tenant.status).toBe(400);
    expect(status.status).toBe(400);
    expect(empty.status).toBe(400);
    expect(fractional.status).toBe(400);
    expect(duplicate.status).toBe(400);
    expect(extra.status).toBe(400);
    expect(forgedCampaign.status).toBe(400);
    expect(forgedCampaign.body).toEqual({ error: "invalid_order_fields" });
    expect(malformed.status).toBe(400);
  });

  it("delegates draft creation and updates to Core only after existing permission checks", async () => {
    const { pool, calls } = createOrderPool();
    const capability = {
      createDraftOrder: vi.fn(async () => "created" as const),
      updateDraftOrder: vi.fn(async () => "updated" as const)
    } as unknown as RinovyxOrderDraftCapabilityPort;
    const app = await appWithPool(pool, undefined, capability);

    const created = await request(app).post("/store/orders").query({ tenantId })
      .send({ customerId, notes: "Draft note", items: [{ productId, quantity: 2 }] });
    const updated = await request(app).patch("/store/orders/00000000-0000-4000-8000-000000000050")
      .query({ tenantId }).send({ notes: "Revised note" });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: "draft" });
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual({ status: "updated" });
    expect(capability.createDraftOrder).toHaveBeenCalledOnce();
    expect(capability.updateDraftOrder).toHaveBeenCalledOnce();
    expect(capability.createDraftOrder.mock.calls[0]?.[3]).toMatchObject({
      customerId, notes: "Draft note", items: [{ productId, quantity: 2 }]
    });
    expect(capability.updateDraftOrder.mock.calls[0]?.[3]).toEqual({ notes: "Revised note" });
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(calls.some(call => call.sql.includes("INSERT INTO orders") || call.sql.includes("UPDATE orders"))).toBe(false);
  });

  it("fails closed when Core order-read capability is missing for order lists", async () => {
    const { pool, calls } = createOrderPool();
    const app = await appWithPool(pool);
    const response = await request(app).get("/store/orders").query({ tenantId });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_read_capability_unavailable" });
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("FROM orders"))).toBe(false);
  });

  it("fails closed when Core order-read capability is missing for order details", async () => {
    const { pool, calls } = createOrderPool();
    const app = await appWithPool(pool);
    const response = await request(app)
      .get(`/store/orders/${buyerContactOrderId}`)
      .query({ tenantId });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_read_capability_unavailable" });
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("FROM orders"))).toBe(false);
    expect(calls.some(call => call.sql.includes("FROM order_items"))).toBe(false);
  });
  it("maps a stopped Core order-read capability to HTTP 503 for order lists", async () => {
    const { pool, calls } = createOrderPool();
    const readOrders = vi.fn(async () => { throw new RinovyxOrderReadCapabilityUnavailableError(); });
    const capability = { readOrder: vi.fn(async () => null), readOrders } as unknown as RinovyxOrderReadCapabilityPort;
    const app = await appWithPool(pool, capability);
    const response = await request(app).get("/store/orders").query({ tenantId });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_read_capability_unavailable" });
    expect(readOrders).toHaveBeenCalledOnce();
    expect(calls.some(call => call.sql.includes("FROM orders"))).toBe(false);
  });

  it("maps a stopped Core order-read capability to HTTP 503 for order details", async () => {
    const { pool, calls } = createOrderPool();
    const readOrder = vi.fn(async () => { throw new RinovyxOrderReadCapabilityUnavailableError(); });
    const capability = { readOrder, readOrders: vi.fn(async () => []) } as unknown as RinovyxOrderReadCapabilityPort;
    const app = await appWithPool(pool, capability);
    const response = await request(app).get(`/store/orders/${buyerContactOrderId}`).query({ tenantId });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_read_capability_unavailable" });
    expect(readOrder).toHaveBeenCalledOnce();
    expect(calls.some(call => call.sql.includes("FROM orders"))).toBe(false);
    expect(calls.some(call => call.sql.includes("FROM order_items"))).toBe(false);
  });
  it("delegates the order list to Core only after the existing order.read authorization boundary", async () => {
    const { pool, calls } = createOrderPool();
    const order = {
      order_id: buyerContactOrderId,
      customer_id: customerId,
      status: "confirmed" as const,
      fulfillment_status: "not_started" as const,
      order_origin: "storefront",
      acquisition_class_snapshot: "rinovyx_platform" as const,
      acquisition_channel_snapshot: "storefront",
      acquisition_actor_snapshot: "rinovyx",
      currency_code: "IRR",
      currency_minor_unit_exponent: 0,
      subtotal_minor_units: "125000",
      payable_total_minor_units: "125000",
      notes: null,
      confirmed_at: new Date("2026-12-16T08:00:00.000Z"),
      seller_delivery_due_at: new Date("2026-12-19T08:00:00.000Z"),
      fulfilled_at: null,
      buyer_received_at: null,
      cancelled_at: null,
      created_at: new Date("2026-12-16T07:00:00.000Z"),
      updated_at: new Date("2026-12-16T08:00:00.000Z")
    };
    const capability = {
      readOrder: vi.fn(async () => null),
      readOrders: vi.fn(async (_transaction: unknown, principal: unknown, status: unknown) => {
        expect((principal as { userId: string }).userId).toBe(userId);
        expect(status).toBe("confirmed");
        return [order];
      })
    } as unknown as RinovyxOrderReadCapabilityPort;
    const app = await appWithPool(pool, capability);

    const response = await request(app).get("/store/orders")
      .query({ tenantId, status: "confirmed" });

    expect(response.status).toBe(200);
    expect(response.body.orders).toHaveLength(1);
    expect(response.body.orders[0]).toMatchObject({
      orderId: buyerContactOrderId,
      status: "confirmed",
      total: "125000",
      currencyCode: "IRR",
    });
    expect(response.body.orders[0]).not.toHaveProperty("sellerDeliveryDueAt");
    expect(response.body.orders[0]).not.toHaveProperty("deliveryDeadlineExtensionStatus");
    expect(capability.readOrders).toHaveBeenCalledOnce();
    expect(capability.readOrders.mock.calls[0]).toHaveLength(3);
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("FROM orders"))).toBe(false);
  });

  it("delegates order detail and item snapshots to Core without exposing buyer-contact ciphertext", async () => {
    const { pool, calls } = createOrderPool();
    const order = {
      order_id: buyerContactOrderId,
      customer_id: customerId,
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
      product_id: productId,
      product_name_snapshot: "Handmade item",
      sku_snapshot: "HM-001",
      quantity: 1,
      unit_price_minor_units: "125000",
      line_total_minor_units: "125000",
      currency_code: "IRR",
      currency_minor_unit_exponent: 0
    };
    const capability = {
      readOrder: vi.fn(async (_transaction: unknown, principal: unknown, id: string) => {
        expect((principal as { userId: string }).userId).toBe(userId);
        expect(id).toBe(buyerContactOrderId);
        return { order, items: [item] };
      }),
      readOrders: vi.fn(async () => [])
    } as unknown as RinovyxOrderReadCapabilityPort;
    const app = await appWithPool(pool, capability);

    const response = await request(app).get(`/store/orders/${buyerContactOrderId}`).query({ tenantId });

    expect(response.status).toBe(200);
    expect(response.body.order.orderId).toBe(buyerContactOrderId);
    expect(response.body.items).toMatchObject([{
      productId,
      productName: "Handmade item",
      quantity: 1,
      lineTotal: "125000"
    }]);
    expect(capability.readOrder).toHaveBeenCalledOnce();
    expect(calls.some(call => call.sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(calls.some(call => call.sql.includes("buyer_contact") || call.sql.includes("ciphertext"))).toBe(false);
  });

  it("allows an authorized manager to read buyer contact without caching the decrypted response", async () => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = buyerContactTestKey;
    const { pool, calls } = createBuyerContactPool("manager");
    const app = await appWithPool(pool);
    const response = await request(app)
      .get(`/store/orders/${buyerContactOrderId}/buyer-contact`)
      .query({ tenantId });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.buyerContact).toEqual({
      name: "Synthetic Buyer",
      phone: "+989120000001"
    });
    expect(JSON.stringify(response.body.buyerContact)).not.toContain("buyer@example.test");
    expect(JSON.stringify(response.body.buyerContact)).not.toContain("Delivery note");
    expect(calls.some(sql => sql.includes("rinovyx_get_storefront_buyer_contact_ciphertext"))).toBe(true);
    expect(calls.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("returns consented shipping details for fulfillment without exposing email or private notes", async () => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = buyerContactTestKey;
    const { pool, calls } = createBuyerContactPool("manager");
    const capability = createRinovyxOrderReadCapability();
    await capability.module.start();
    const app = await appWithPool(pool, capability.port);
    const response = await request(app)
      .get(`/store/orders/${buyerContactOrderId}/shipping-details`)
      .query({ tenantId });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.shippingDetails).toEqual({
      name: "Synthetic Buyer",
      phone: "+989120000001",
      address: "خیابان نمونه، پلاک ۱۲",
      postalCode: "1234567890"
    });
    expect(JSON.stringify(response.body.shippingDetails)).not.toContain("buyer@example.test");
    expect(JSON.stringify(response.body.shippingDetails)).not.toContain("Delivery note");
    expect(calls.some(sql => sql.includes("rinovyx_get_storefront_buyer_shipping_details_ciphertext"))).toBe(true);
    expect(calls.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("fails closed when the Core shipping-details read capability is not running", async () => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = buyerContactTestKey;
    const { pool, calls } = createBuyerContactPool("manager");
    const capability = createRinovyxOrderReadCapability();
    const app = await appWithPool(pool, capability.port);
    const response = await request(app)
      .get(`/store/orders/${buyerContactOrderId}/shipping-details`)
      .query({ tenantId });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_read_capability_unavailable" });
    expect(calls.some(sql => sql.includes("rinovyx_get_storefront_buyer_shipping_details_ciphertext"))).toBe(false);
  });

  it.each(["editor", "viewer"])("denies %s shipping-details access before reading ciphertext", async role => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = buyerContactTestKey;
    const { pool, calls } = createBuyerContactPool(role);
    const app = await appWithPool(pool);
    const response = await request(app)
      .get(`/store/orders/${buyerContactOrderId}/shipping-details`)
      .query({ tenantId });

    expect(response.status).toBe(404);
    expect(calls.some(sql => sql.includes("rinovyx_get_storefront_buyer_shipping_details_ciphertext"))).toBe(false);
    expect(calls.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it.each(["editor", "viewer"])("denies %s buyer-contact access before reading ciphertext", async role => {
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = buyerContactTestKey;
    const { pool, calls } = createBuyerContactPool(role);
    const app = await appWithPool(pool);
    const response = await request(app)
      .get(`/store/orders/${buyerContactOrderId}/buyer-contact`)
      .query({ tenantId });

    expect(response.status).toBe(404);
    expect(calls.some(sql => sql.includes("rinovyx_get_storefront_buyer_contact_ciphertext"))).toBe(false);
    expect(calls.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("disables the legacy seller payment attestation route in the buyer-paid service-fee model", async () => {
    const { pool, calls } = createSellerPaymentAttestationPool();
    const app = await appWithPool(pool);
    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/payment-receipt")
      .query({ tenantId })
      .send({ idempotencyKey: "seller-payment-attest-0001" });

    expect(response.status).toBe(410);
    expect(response.body).toEqual({ error: "seller_payment_receipt_not_in_v1" });
    expect(calls).toHaveLength(0);
  });

  it("delegates inventory reservation to Core while keeping financial snapshots in the API transaction", async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const events: string[] = [];
    let orderStatusAtSnapshot: string | null = null;
    let simulatedOrderStatus = "draft";
    const client = {
      query: async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes("INSERT INTO rinovyx_order_financial_snapshots")) {
          events.push("financial-snapshot");
          orderStatusAtSnapshot = simulatedOrderStatus;
        }
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
          return { rows: [{
            status: "draft", subtotal_minor_units: "1250000", total_minor_units: "1250000",
            currency_code: "IRR", currency_minor_unit_exponent: 0, order_origin: "merchant_panel"
          }], rowCount: 1 };
        }
        if (sql.includes("SELECT count(*)::text AS count FROM order_items")) {
          return { rows: [{ count: "1" }], rowCount: 1 };
        }
        if (sql.includes("UPDATE orders SET status")) {
          return { rows: [{ order_id: "00000000-0000-4000-8000-000000000050" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const reserveOrderInventory = vi.fn(async (transaction: unknown, principal: unknown, requestedOrderId: string) => {
      expect(typeof (transaction as { query?: unknown }).query).toBe("function");
      expect((principal as { userId: string }).userId).toBe(userId);
      expect(requestedOrderId).toBe("00000000-0000-4000-8000-000000000050");
      events.push("inventory-reserved");
      return "reserved" as const;
    });
    const capability = { reserveOrderInventory } as unknown as RinovyxOrderInventoryCapabilityPort;
    const transitionOrder = vi.fn(async () => {
      events.push("core-confirm");
      simulatedOrderStatus = "confirmed";
      return "updated" as const;
    });
    const stateCapability = { transitionOrder } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, capability, stateCapability);

    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/confirm")
      .query({ tenantId })
      .send({});

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "confirmed" });
    expect(reserveOrderInventory).toHaveBeenCalledOnce();
    expect(transitionOrder).toHaveBeenCalledOnce();
    expect(events).toEqual(["inventory-reserved", "financial-snapshot", "core-confirm"]);
    expect(orderStatusAtSnapshot).toBe("draft");
    expect(transitionOrder).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId }), "00000000-0000-4000-8000-000000000050", "confirm");
    expect(calls.some(call => call.sql.includes("UPDATE orders SET status"))).toBe(false);
    expect(calls.filter(call => call.sql.includes("INSERT INTO rinovyx_order_financial_snapshots"))).toHaveLength(1);
    expect(calls.some(call => call.sql.includes("INSERT INTO rinovyx_order_stock_reservations"))).toBe(false);
    expect(calls.some(call => call.sql.includes("UPDATE products SET stock_quantity"))).toBe(false);
  });

  it("snapshots seller receiving instructions before confirming an accepted storefront order", async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const events: string[] = [];
    const client = {
      query: async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
          return { rows: [{
            status: "draft", subtotal_minor_units: "1250000", total_minor_units: "1250000",
            currency_code: "IRR", currency_minor_unit_exponent: 0, order_origin: "storefront"
          }], rowCount: 1 };
        }
        if (sql.includes("FROM rinovyx_deposit_order_snapshots")) {
          return { rows: [{ snapshot_id: "00000000-0000-4000-8000-000000000051" }], rowCount: 1 };
        }
        if (sql.includes("FROM rinovyx_deposit_ledger_events") && sql.includes("event_type = 'seller_rejected'")) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("FROM rinovyx_deposit_ledger_events") && sql.includes("event_type IN")) {
          return { rows: [{ event_type: "deposit_verified" }], rowCount: 1 };
        }
        if (sql.includes("FROM public.rinovyx_seller_receiving_details")) {
          return { rows: [{
            receiving_method: "card_to_card",
            account_holder_name_ciphertext: "v1.synthetic-holder",
            card_number_ciphertext: "v1.synthetic-card",
            iban_ciphertext: null,
            card_last_four: "8265",
            iban_last_four: null,
            version: "3"
          }], rowCount: 1 };
        }
        if (sql.includes("SELECT count(*)::text AS count FROM order_items")) {
          return { rows: [{ count: "1" }], rowCount: 1 };
        }
        if (sql.includes("FROM order_items") && sql.includes("ORDER BY order_item_id")) {
          return { rows: [{
            order_item_id: "00000000-0000-4000-8000-000000000052",
            line_total_minor_units: "1250000"
          }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_order_seller_receiving_snapshots")) {
          events.push("seller-receiving-snapshot");
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO rinovyx_order_financial_snapshots")) {
          events.push("financial-snapshot");
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const reserveOrderInventory = vi.fn(async () => {
      events.push("inventory-reserved");
      return "reserved" as const;
    });
    const inventoryCapability = { reserveOrderInventory } as unknown as RinovyxOrderInventoryCapabilityPort;
    const transitionOrder = vi.fn(async () => {
      events.push("core-confirm");
      return "updated" as const;
    });
    const stateCapability = { transitionOrder } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, inventoryCapability, stateCapability);

    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/confirm")
      .query({ tenantId })
      .send({ confirmSubtotalOnly: true });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "confirmed" });
    expect(reserveOrderInventory).toHaveBeenCalledOnce();
    expect(transitionOrder).toHaveBeenCalledOnce();
    expect(events).toEqual([
      "inventory-reserved", "seller-receiving-snapshot", "financial-snapshot", "core-confirm"
    ]);
    const snapshotInsert = calls.find(call => call.sql.includes("INSERT INTO public.rinovyx_order_seller_receiving_snapshots"));
    expect(snapshotInsert?.values).toEqual([
      tenantId,
      "00000000-0000-4000-8000-000000000050",
      "card_to_card",
      "v1.synthetic-holder",
      "v1.synthetic-card",
      null,
      "8265",
      null,
      "3",
      userId
    ]);
  });

  it("records completed buyer fee-checkout seller acceptance before the canonical order confirmation", async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const events: string[] = [];
    const client = {
      query: async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
          return { rows: [{
            status: "draft", subtotal_minor_units: "1250000", total_minor_units: "1250000",
            currency_code: "IRR", currency_minor_unit_exponent: 0, order_origin: "storefront"
          }], rowCount: 1 };
        }
        if (sql.includes("rinovyx_get_fee_checkout_order_gate")) {
          return { rows: [{ result: {
            kind: "completed", checkoutId: "00000000-0000-4000-8000-000000000061", state: "completed"
          } }], rowCount: 1 };
        }
        if (sql.includes("FROM public.rinovyx_seller_receiving_details")) {
          return { rows: [{
            receiving_method: "cash_on_handoff",
            account_holder_name_ciphertext: null,
            card_number_ciphertext: null,
            iban_ciphertext: null,
            card_last_four: null,
            iban_last_four: null,
            version: "4"
          }], rowCount: 1 };
        }
        if (sql.includes("SELECT count(*)::text AS count FROM order_items")) {
          return { rows: [{ count: "1" }], rowCount: 1 };
        }
        if (sql.includes("FROM order_items") && sql.includes("ORDER BY order_item_id")) {
          return { rows: [{
            order_item_id: "00000000-0000-4000-8000-000000000052",
            line_total_minor_units: "1250000"
          }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_order_seller_receiving_snapshots")) {
          events.push("seller-receiving-snapshot");
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO rinovyx_order_financial_snapshots")) {
          events.push("financial-snapshot");
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("rinovyx_record_seller_fee_checkout_acceptance")) {
          events.push("seller-fee-checkout-accepted");
          return { rows: [{ result: { kind: "accepted" } }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const reserveOrderInventory = vi.fn(async () => {
      events.push("inventory-reserved");
      return "reserved" as const;
    });
    const inventoryCapability = { reserveOrderInventory } as unknown as RinovyxOrderInventoryCapabilityPort;
    const transitionOrder = vi.fn(async () => {
      events.push("core-confirm");
      return "updated" as const;
    });
    const stateCapability = { transitionOrder } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, inventoryCapability, stateCapability);

    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/confirm")
      .query({ tenantId })
      .send({ confirmSubtotalOnly: true });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "confirmed" });
    expect(reserveOrderInventory).toHaveBeenCalledOnce();
    expect(calls.some(call => call.sql.includes("rinovyx_record_seller_fee_checkout_acceptance"))).toBe(true);
    expect(calls.some(call => call.sql.includes("FROM rinovyx_deposit_order_snapshots"))).toBe(false);
    expect(events).toEqual([
      "inventory-reserved", "seller-receiving-snapshot", "financial-snapshot",
      "seller-fee-checkout-accepted", "core-confirm"
    ]);
    expect(transitionOrder).toHaveBeenCalledOnce();
  });

  it("blocks order confirmation and financial snapshots when Core reports insufficient stock", async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const client = {
      query: async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
          return { rows: [{
            status: "draft", subtotal_minor_units: "1250000", total_minor_units: "1250000",
            currency_code: "IRR", currency_minor_unit_exponent: 0, order_origin: "merchant_panel"
          }], rowCount: 1 };
        }
        if (sql.includes("SELECT count(*)::text AS count FROM order_items")) {
          return { rows: [{ count: "1" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const reserveOrderInventory = vi.fn(async () => "insufficient_stock" as const);
    const capability = { reserveOrderInventory } as unknown as RinovyxOrderInventoryCapabilityPort;
    const stateCapability = { transitionOrder: vi.fn(async () => "updated" as const) } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, capability, stateCapability);

    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/confirm")
      .query({ tenantId })
      .send({});

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "insufficient_stock" });
    expect(reserveOrderInventory).toHaveBeenCalledOnce();
    expect(calls.some(call => call.sql.includes("INSERT INTO rinovyx_order_financial_snapshots"))).toBe(false);
    expect(calls.some(call => call.sql.includes("UPDATE orders SET status"))).toBe(false);
    expect(calls.some(call => call.sql.includes("INSERT INTO security_audit_events"))).toBe(false);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });

  it("delegates cancellation inventory release to Core inside the authorized tenant transaction", async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const client = {
      query: async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("UPDATE orders SET status")) {
          return { rows: [{ order_id: "00000000-0000-4000-8000-000000000050" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const releaseOrderInventory = vi.fn(async (transaction: unknown, principal: unknown, requestedOrderId: string) => {
      expect(typeof (transaction as { query?: unknown }).query).toBe("function");
      expect((principal as { userId: string }).userId).toBe(userId);
      expect(requestedOrderId).toBe("00000000-0000-4000-8000-000000000050");
      return "released" as const;
    });
    const capability = {
      reserveOrderInventory: vi.fn(async () => "reserved" as const),
      releaseOrderInventory
    } as unknown as RinovyxOrderInventoryCapabilityPort;
    const stateCapability = { transitionOrder: vi.fn(async () => "updated" as const) } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, capability, stateCapability);

    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/cancel")
      .query({ tenantId })
      .send({});

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "cancelled" });
    expect(releaseOrderInventory).toHaveBeenCalledOnce();
    expect(calls.some(call => call.sql.includes("UPDATE products SET stock_quantity"))).toBe(false);
    expect(calls.some(call => call.sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("returns not found when Core cannot locate the order in the selected tenant", async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const client = {
      query: async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const releaseOrderInventory = vi.fn(async () => "not_found" as const);
    const capability = { reserveOrderInventory: vi.fn(), releaseOrderInventory } as unknown as RinovyxOrderInventoryCapabilityPort;
    const stateCapability = { transitionOrder: vi.fn(async () => "not_found" as const) } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, capability, stateCapability);

    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/cancel")
      .query({ tenantId })
      .send({});

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "order_not_found" });
    expect(releaseOrderInventory).toHaveBeenCalledOnce();
    expect(calls.some(call => call.sql.includes("UPDATE orders SET status"))).toBe(false);
  });

  it("does not invoke any seller payment receipt capability in V1", async () => {
    const app = await appWithPrincipal();
    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/payment-receipt")
      .query({ tenantId })
      .send({ idempotencyKey: "seller-receipt-2026-001" });

    expect(response.status).toBe(410);
    expect(response.body).toEqual({ error: "seller_payment_receipt_not_in_v1" });
  });

  it.each(["confirm", "cancel"] as const)("fails closed when the Core order-state capability is unavailable for %s", async action => {
    const { pool, calls } = createOrderPool();
    const app = await appWithPool(pool);
    const response = await request(app)
      .post(`/store/orders/00000000-0000-4000-8000-000000000050/${action}`)
      .query({ tenantId })
      .send({});

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_core_unavailable" });
    expect(calls.some(call => call.sql.includes("FROM orders"))).toBe(false);
    expect(calls.some(call => call.sql.includes("UPDATE orders SET status"))).toBe(false);
    expect(calls.some(call => call.sql.includes("UPDATE products SET stock_quantity"))).toBe(false);
    expect(calls.some(call => call.sql.includes("INSERT INTO rinovyx_order_financial_snapshots"))).toBe(false);
  });

  it.each(["confirm", "cancel"] as const)("fails closed when the Core inventory capability is unavailable for %s", async action => {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const client = {
      query: async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (action === "confirm" && sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
          return { rows: [{
            status: "draft", subtotal_minor_units: "1250000", total_minor_units: "1250000",
            currency_code: "IRR", currency_minor_unit_exponent: 0, order_origin: "merchant_panel"
          }], rowCount: 1 };
        }
        if (action === "confirm" && sql.includes("SELECT count(*)::text AS count FROM order_items")) {
          return { rows: [{ count: "1" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const transitionOrder = vi.fn(async () => "updated" as const);
    const stateCapability = { transitionOrder } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, undefined, stateCapability);

    const response = await request(app)
      .post(`/store/orders/00000000-0000-4000-8000-000000000050/${action}`)
      .query({ tenantId })
      .send({});

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_inventory_capability_unavailable" });
    expect(calls.some(call => call.sql.includes("UPDATE products SET stock_quantity"))).toBe(false);
    expect(calls.some(call => call.sql.includes("UPDATE rinovyx_order_stock_reservations"))).toBe(false);
    expect(calls.some(call => call.sql.includes("INSERT INTO rinovyx_order_financial_snapshots"))).toBe(false);
    expect(transitionOrder).not.toHaveBeenCalled();
    if (action === "cancel") {
      expect(calls.some(call => call.sql.includes("FROM orders"))).toBe(false);
    } else {
      expect(calls.some(call => call.sql.includes("FROM orders") && call.sql.includes("FOR UPDATE"))).toBe(true);
    }
  });

  it.each(["confirm", "cancel"] as const)("maps a stopped inventory Core to HTTP 503 for %s", async action => {
    const calls: string[] = [];
    const client = {
      query: async (sql: string) => {
        calls.push(sql);
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (action === "confirm" && sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
          return { rows: [{
            status: "draft", subtotal_minor_units: "1250000", total_minor_units: "1250000",
            currency_code: "IRR", currency_minor_unit_exponent: 0, order_origin: "merchant_panel"
          }], rowCount: 1 };
        }
        if (action === "confirm" && sql.includes("SELECT count(*)::text AS count FROM order_items")) {
          return { rows: [{ count: "1" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const unavailable = async (): Promise<never> => { throw new RinovyxOrderInventoryCapabilityUnavailableError(); };
    const inventoryCapability = {
      reserveOrderInventory: unavailable,
      releaseOrderInventory: unavailable
    } as unknown as RinovyxOrderInventoryCapabilityPort;
    const transitionOrder = vi.fn(async () => "updated" as const);
    const stateCapability = { transitionOrder } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, inventoryCapability, stateCapability);

    const response = await request(app)
      .post(`/store/orders/00000000-0000-4000-8000-000000000050/${action}`)
      .query({ tenantId })
      .send({});

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "order_inventory_capability_unavailable" });
    expect(calls.some(sql => sql.includes("UPDATE products SET stock_quantity"))).toBe(false);
    expect(calls.some(sql => sql.includes("UPDATE rinovyx_order_stock_reservations"))).toBe(false);
    expect(calls.some(sql => sql.includes("INSERT INTO rinovyx_order_financial_snapshots"))).toBe(false);
    expect(transitionOrder).not.toHaveBeenCalled();
  });

  it.each(["confirm", "cancel"] as const)("rolls back inventory work when Core rejects the %s transition", async action => {
    const calls: string[] = [];
    const client = {
      query: async (sql: string) => {
        calls.push(sql);
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (action === "confirm" && sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
          return { rows: [{
            status: "draft", subtotal_minor_units: "1250000", total_minor_units: "1250000",
            currency_code: "IRR", currency_minor_unit_exponent: 0, order_origin: "merchant_panel"
          }], rowCount: 1 };
        }
        if (action === "confirm" && sql.includes("SELECT count(*)::text AS count FROM order_items")) {
          return { rows: [{ count: "1" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const reserveOrderInventory = vi.fn(async () => "reserved" as const);
    const releaseOrderInventory = vi.fn(async () => "released" as const);
    const inventoryCapability = {
      reserveOrderInventory, releaseOrderInventory
    } as unknown as RinovyxOrderInventoryCapabilityPort;
    const transitionOrder = vi.fn(async () => "not_transitionable" as const);
    const stateCapability = { transitionOrder } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, inventoryCapability, stateCapability);

    const response = await request(app)
      .post(`/store/orders/00000000-0000-4000-8000-000000000050/${action}`)
      .query({ tenantId })
      .send({});

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "tenant_service_unavailable" });
    expect(calls).toContain("ROLLBACK");
    expect(calls).not.toContain("COMMIT");
    expect(calls.some(sql => sql.includes("INSERT INTO rinovyx_order_financial_snapshots"))).toBe(action === "confirm");
    expect(transitionOrder).toHaveBeenCalledOnce();
    if (action === "confirm") expect(reserveOrderInventory).toHaveBeenCalledOnce();
    else expect(releaseOrderInventory).toHaveBeenCalledOnce();
  });

  it("rejects invalid lifecycle route identifiers before DB access", async () => {
    const app = await appWithPrincipal();
    const response = await request(app).post("/store/orders/not-a-uuid/confirm").query({ tenantId: "tenant-a" }).send({});
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_order_id" });
  });

  it("does not copy untrusted customer campaign attribution onto a new order", async () => {
    const { pool, calls } = createOrderPool();
    const app = await appWithPool(pool);
    const response = await request(app).post("/store/orders").query({ tenantId })
      .send({ customerId, items: [{ productId, quantity: 1 }] });

    expect(response.status).toBe(201);
    const customerLookup = calls.find(call => call.sql.includes("FROM customers WHERE tenant_id"));
    expect(customerLookup?.values).toEqual([tenantId, customerId]);
    const productLookup = calls.find(call => call.sql.includes('FROM products WHERE tenant_id'));
    expect(productLookup?.sql).toContain("availability_status = 'active'");
    const orderInsert = calls.find(call => call.sql.includes("INSERT INTO orders"));
    expect(orderInsert?.values[1]).toBe(tenantId);
    expect(orderInsert?.values[2]).toBe(customerId);
    expect(orderInsert?.values[3]).toBeNull();
    expect(orderInsert?.sql).not.toContain("acquisition_class_snapshot");
    expect(orderInsert?.sql).toContain("order_origin");
    expect(calls.some(call => call.sql.includes("INSERT INTO order_items"))).toBe(true);
    expect(calls.some(call => call.sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });

  it("rejects draft order edits when a requested product is no longer active", async () => {
    const { pool, calls } = createDraftUpdatePool();
    const app = await appWithPool(pool);
    const response = await request(app)
      .patch("/store/orders/00000000-0000-4000-8000-000000000050")
      .query({ tenantId })
      .send({ items: [{ productId, quantity: 1 }] });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "active_products_required" });
    const productLookup = calls.find(call => call.sql.includes("FROM products WHERE tenant_id"));
    expect(productLookup?.sql).toContain("availability_status = 'active'");
    expect(calls.some(call => call.sql.includes("UPDATE orders SET"))).toBe(false);
  });


  it("delegates cancellation state mutation to Core after inventory release in the same tenant transaction", async () => {
    const calls: string[] = [];
    const client = {
      query: async (sql: string) => {
        calls.push(sql);
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const releaseOrderInventory = vi.fn(async () => "released" as const);
    const inventoryCapability = {
      reserveOrderInventory: vi.fn(),
      releaseOrderInventory
    } as unknown as RinovyxOrderInventoryCapabilityPort;
    const transitionOrder = vi.fn(async () => "updated" as const);
    const stateCapability = { transitionOrder } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, inventoryCapability, stateCapability);

    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/cancel")
      .query({ tenantId })
      .send({});

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "cancelled" });
    expect(releaseOrderInventory).toHaveBeenCalledOnce();
    expect(transitionOrder).toHaveBeenCalledOnce();
    expect(transitionOrder).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ userId }),
      "00000000-0000-4000-8000-000000000050", "cancel"
    );
    expect(calls.some(sql => sql.includes("UPDATE orders SET status"))).toBe(false);
    expect(calls.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("blocks legacy seller fulfillment until buyer delivery confirmation is wired", async () => {
    const { pool, calls } = createOrderPool();
    const transitionOrder = vi.fn(async () => "updated" as const);
    const stateCapability = { transitionOrder } as unknown as RinovyxOrderStateTransitionCapabilityPort;
    const app = await appWithPool(pool, undefined, undefined, undefined, stateCapability);

    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000050/fulfill")
      .query({ tenantId })
      .send({});

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "delivery_confirmation_workflow_not_available" });
    expect(transitionOrder).not.toHaveBeenCalled();
    expect(calls.some(call => call.sql.includes("UPDATE orders SET status"))).toBe(false);
    expect(calls.some(call => call.sql.includes("INSERT INTO rinovyx_order_financial_snapshots"))).toBe(false);
  });

});
