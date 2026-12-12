import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxOrderRouter } from "../../src/api/rinovyx-order-router.js";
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

function createOrderPool(activeSuspension = false, includeAttribution = true) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
        return { rows: [{ order_id: "00000000-0000-4000-8000-000000000070", customer_id: customerId, status: "draft" }], rowCount: 1 };
      }
      if (sql.includes("SELECT count(*)::text AS count FROM order_items")) {
        return { rows: [{ count: "1" }], rowCount: 1 };
      }
      if (sql.includes("SELECT clock_timestamp()")) {
        return { rows: [{ qualified_at: "2026-12-12T00:00:00.000Z" }], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_customer_attributions")) {
        return { rows: includeAttribution ? [{ attribution_id: "00000000-0000-4000-8000-000000000099", campaign_id: campaignId, referred_at: "2026-12-01T00:00:00.000Z", expires_at: "2026-12-31T00:00:00.000Z" }] : [], rowCount: includeAttribution ? 1 : 0 };
      }
      if (sql.includes("UPDATE orders") && sql.includes("attribution_qualified_at")) {
        return { rows: [{ order_id: "00000000-0000-4000-8000-000000000070" }], rowCount: 1 };
      }
      if (sql.includes("FROM tenant_memberships")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_merchant_service_suspensions")) { return { rows: activeSuspension ? [{ suspension_id: "00000000-0000-4000-8000-000000000050" }] : [], rowCount: activeSuspension ? 1 : 0 }; }
      if (sql.includes("FROM tenants WHERE id")) {
        return { rows: [{ currency_code: "IRR", currency_minor_unit_exponent: 0 }], rowCount: 1 };
      }
      if (sql.includes("FROM customers WHERE tenant_id")) {
        return { rows: [{ customer_id: customerId, campaign_id: campaignId }], rowCount: 1 };
      }
      if (sql.includes("FROM products WHERE tenant_id")) {
        return { rows: [{ product_id: productId, name: "محصول آزمایشی", sku: "SKU-1", price_minor_units: "1250000" }], rowCount: 1 };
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

async function appWithPool(pool: unknown) {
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
  app.use(createRinovyxOrderRouter(pool as never));
  return app;
}
async function appWithPrincipal() { return appWithPool(unusedPool); }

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
    const malformed = await request(app).patch("/store/orders/not-a-uuid").query({ tenantId: "tenant-a" }).send({ notes: "x" });
    expect(tenant.status).toBe(400);
    expect(status.status).toBe(400);
    expect(empty.status).toBe(400);
    expect(fractional.status).toBe(400);
    expect(duplicate.status).toBe(400);
    expect(extra.status).toBe(400);
    expect(malformed.status).toBe(400);
  });

  it("rejects invalid lifecycle route identifiers before DB access", async () => {
    const app = await appWithPrincipal();
    const response = await request(app).post("/store/orders/not-a-uuid/confirm").query({ tenantId: "tenant-a" }).send({});
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_order_id" });
  });

  it("blocks new order creation while the merchant is suspended", async () => {
    const { pool, calls } = createOrderPool(true);
    const app = await appWithPool(pool);
    const response = await request(app).post("/store/orders").query({ tenantId }).send({ items: [{ productId, quantity: 1 }] });
    expect(response.status).toBe(423);
    expect(response.body).toEqual({ error: "merchant_services_suspended" });
    expect(calls.some(call => call.sql.includes("INSERT INTO orders"))).toBe(false);
    expect(calls.some(call => call.sql === "ROLLBACK")).toBe(true);
  });

  it("blocks confirming a draft order during merchant suspension", async () => {
    const { pool, calls } = createOrderPool(true);
    const app = await appWithPool(pool);
    const response = await request(app).post("/store/orders/00000000-0000-4000-8000-000000000070/confirm").query({ tenantId });
    expect(response.status).toBe(423);
    expect(response.body).toEqual({ error: "merchant_services_suspended" });
    expect(calls.some(call => call.sql.includes("UPDATE orders SET status"))).toBe(false);
    expect(calls.some(call => call.sql === "ROLLBACK")).toBe(true);
  });

  it("snapshots the latest valid customer attribution at the database confirmation instant", async () => {
    const { pool, calls } = createOrderPool();
    const app = await appWithPool(pool);
    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000070/confirm")
      .query({ tenantId });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "confirmed" });
    const clock = calls.find(call => call.sql.includes("SELECT clock_timestamp()"));
    expect(clock).toBeDefined();
    const lookup = calls.find(call => call.sql.includes("FROM rinovyx_customer_attributions"));
    expect(lookup?.values).toEqual([tenantId, customerId, "2026-12-12T00:00:00.000Z"]);
    expect(lookup?.sql).toContain("referred_at <= $3::timestamptz");
    expect(lookup?.sql).toContain("expires_at > $3::timestamptz");
    const update = calls.find(call => call.sql.includes("UPDATE orders") && call.sql.includes("attribution_qualified_at"));
    expect(update?.values).toEqual([
      "2026-12-12T00:00:00.000Z",
      campaignId,
      "00000000-0000-4000-8000-000000000099",
      "2026-12-01T00:00:00.000Z",
      "2026-12-31T00:00:00.000Z",
      tenantId,
      "00000000-0000-4000-8000-000000000070"
    ]);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });

  it("confirms an order without commission attribution when no referral is valid", async () => {
    const { pool, calls } = createOrderPool(false, false);
    const app = await appWithPool(pool);
    const response = await request(app)
      .post("/store/orders/00000000-0000-4000-8000-000000000070/confirm")
      .query({ tenantId });
    expect(response.status).toBe(200);
    const update = calls.find(call => call.sql.includes("UPDATE orders") && call.sql.includes("attribution_qualified_at"));
    expect(update?.values).toEqual([
      "2026-12-12T00:00:00.000Z", null, null, null, null, tenantId,
      "00000000-0000-4000-8000-000000000070"
    ]);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });

  it("copies the customer's campaign attribution onto the new order inside the same tenant transaction", async () => {
    const { pool, calls } = createOrderPool();
    const app = await appWithPool(pool);
    const response = await request(app).post("/store/orders").query({ tenantId })
      .send({ customerId, items: [{ productId, quantity: 1 }] });

    expect(response.status).toBe(201);
    const customerLookup = calls.find(call => call.sql.includes("FROM customers WHERE tenant_id"));
    expect(customerLookup?.values).toEqual([tenantId, customerId]);
    const orderInsert = calls.find(call => call.sql.includes("INSERT INTO orders"));
    expect(orderInsert?.values[1]).toBe(tenantId);
    expect(orderInsert?.values[2]).toBe(customerId);
    expect(orderInsert?.values[3]).toBe(campaignId);
    expect(calls.some(call => call.sql.includes("INSERT INTO order_items"))).toBe(true);
    expect(calls.some(call => call.sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });
});
