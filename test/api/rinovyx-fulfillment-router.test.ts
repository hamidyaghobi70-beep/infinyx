import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxFulfillmentRouter } from "../../src/api/rinovyx-fulfillment-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};
async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
    subject: "rinovyx-fulfillment-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
  app.use(express.json());
  app.use(createRinovyxFulfillmentRouter(unusedPool as never));
  return app;
}
describe("RINOVYX seller fulfilment API", () => {
  it("requires authentication", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxFulfillmentRouter(unusedPool as never));
    const response = await request(app).post("/store/orders/00000000-0000-4000-8000-000000000002/fulfillment/advance")
      .query({ tenantId: "tenant-a" }).send({});
    expect(response.status).toBe(401);
  });
  it("rejects malformed tenant/order IDs before database access", async () => {
    const app = await authenticatedApp();
    const badTenant = await request(app).get("/store/orders/00000000-0000-4000-8000-000000000002/fulfillment")
      .query({ tenantId: " " });
    const badOrder = await request(app).get("/store/orders/not-a-uuid/fulfillment")
      .query({ tenantId: "tenant-a" });
    expect(badTenant.status).toBe(400);
    expect(badOrder.status).toBe(400);
  });
  it("rejects unknown fields and unsafe notes", async () => {
    const app = await authenticatedApp();
    const url = "/store/orders/00000000-0000-4000-8000-000000000002/fulfillment/advance";
    const unknown = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ arbitrary: true });
    const note = await request(app).post(url).query({ tenantId: "tenant-a" }).send({ note: "x".repeat(501) });
    expect(unknown.status).toBe(400);
    expect(note.status).toBe(400);
  });
});
