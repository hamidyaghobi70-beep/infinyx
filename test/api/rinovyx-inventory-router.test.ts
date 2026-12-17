import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxInventoryRouter } from "../../src/api/rinovyx-inventory-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

function authorizedPool() {
  return {
    query: async () => ({ rows: [], rowCount: 0 }),
    connect: async () => ({
      query: async (sql: string) => {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner", generation: 1, version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("infinyx_get_active_merchant_suspension")) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined
    })
  };
}

async function authenticatedApp(
  pool: unknown = unusedPool,
  sellerStoreCapability?: unknown
) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
    subject: "rinovyx-inventory-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxInventoryRouter(pool as never, sellerStoreCapability as never));
  return app;
}

describe("RINOVYX seller inventory API", () => {
  it("requires authentication", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxInventoryRouter(unusedPool as never));
    const response = await request(app).get("/store/products/00000000-0000-4000-8000-000000000002/inventory")
      .query({ tenantId: "tenant-a" });
    expect(response.status).toBe(401);
  });

  it("rejects malformed tenant and product identifiers before database access", async () => {
    const app = await authenticatedApp();
    const tenant = await request(app).get("/store/products/00000000-0000-4000-8000-000000000002/inventory")
      .query({ tenantId: " " });
    const product = await request(app).get("/store/products/not-a-uuid/inventory")
      .query({ tenantId: "tenant-a" });
    expect(tenant.status).toBe(400);
    expect(tenant.body).toEqual({ error: "invalid_tenant_selector" });
    expect(product.status).toBe(400);
    expect(product.body).toEqual({ error: "invalid_product_id" });
  });

  it("rejects negative, fractional, oversized and unknown inventory fields", async () => {
    const app = await authenticatedApp();
    const url = "/store/products/00000000-0000-4000-8000-000000000002/inventory";
    const [negative, fractional, oversized, unknown] = await Promise.all([
      request(app).patch(url).query({ tenantId: "tenant-a" }).send({ stockQuantity: -1 }),
      request(app).patch(url).query({ tenantId: "tenant-a" }).send({ stockQuantity: 1.5 }),
      request(app).patch(url).query({ tenantId: "tenant-a" }).send({ stockQuantity: 2147483648 }),
      request(app).patch(url).query({ tenantId: "tenant-a" }).send({ stockQuantity: 2, arbitrary: true })
    ]);
    expect(negative.status).toBe(400);
    expect(fractional.status).toBe(400);
    expect(oversized.status).toBe(400);
    expect(unknown.status).toBe(400);
  });

  it("rejects inconsistent out-of-stock declarations", async () => {
    const app = await authenticatedApp();
    const url = "/store/products/00000000-0000-4000-8000-000000000002/inventory";
    const response = await request(app).patch(url).query({ tenantId: "tenant-a" })
      .send({ stockQuantity: 3, availabilityStatus: "out_of_stock" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "out_of_stock_requires_zero_quantity" });
  });

  it("rejects invalid availability values", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000002/inventory")
      .query({ tenantId: "tenant-a" }).send({ availabilityStatus: "available" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_availability_status" });
  });

  it("fails closed when the seller-store Core capability is unavailable", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .get("/store/products/00000000-0000-4000-8000-000000000002/inventory")
      .query({ tenantId: "tenant-a" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "tenant_service_unavailable" });
  });

  it("reads inventory through the seller-store Core capability", async () => {
    const capability = {
      readInventory: async () => ({
        stock_quantity: 4, availability_status: "active", archived_at: null
      })
    };
    const app = await authenticatedApp(authorizedPool(), capability);
    const response = await request(app)
      .get("/store/products/00000000-0000-4000-8000-000000000002/inventory")
      .query({ tenantId: "tenant-a" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      inventory: { stockQuantity: 4, availabilityStatus: "active", stockTrackingEnabled: true }
    });
  });

  it("prevents disabling stock tracking while an active order reservation must remain restorable", async () => {
    const capability = {
      updateInventory: async () => "active_reservations"
    };
    const app = await authenticatedApp(authorizedPool(), capability);
    const response = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000002/inventory")
      .query({ tenantId: "tenant-a" }).send({ stockQuantity: null });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: "stock_tracking_cannot_be_disabled_with_active_reservations"
    });
  });
});
