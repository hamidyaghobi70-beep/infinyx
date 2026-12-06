import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxOrderRouter } from "../../src/api/rinovyx-order-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function appWithPrincipal() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-order-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxOrderRouter(unusedPool as never));
  return app;
}

describe("RINOVYX Order API boundary", () => {
  it("rejects unauthenticated order reads and writes", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxOrderRouter(unusedPool as never));
    const listed = await request(app).get("/store/orders").query({ tenantId: "tenant-a" });
    const created = await request(app).post("/store/orders").query({ tenantId: "tenant-a" })
      .send({ items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }] });
    expect(listed.status).toBe(401);
    expect(created.status).toBe(401);
  });

  it("validates tenant selectors, filters, item quantities and strict request fields before DB access", async () => {
    const app = await appWithPrincipal();
    const tenant = await request(app).get("/store/orders").query({ tenantId: " " });
    const status = await request(app).get("/store/orders").query({ tenantId: "tenant-a", status: "paid" });
    const empty = await request(app).post("/store/orders").query({ tenantId: "tenant-a" }).send({ items: [] });
    const fractional = await request(app).post("/store/orders").query({ tenantId: "tenant-a" })
      .send({ items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1.5 }] });
    const duplicate = await request(app).post("/store/orders").query({ tenantId: "tenant-a" })
      .send({ items: [
        { productId: "00000000-0000-4000-8000-000000000002", quantity: 1 },
        { productId: "00000000-0000-4000-8000-000000000002", quantity: 2 }
      ] });
    const extra = await request(app).post("/store/orders").query({ tenantId: "tenant-a" })
      .send({ items: [{ productId: "00000000-0000-4000-8000-000000000002", quantity: 1 }], paymentMethod: "card" });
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
});
