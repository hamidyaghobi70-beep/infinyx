import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxCustomerRouter } from "../../src/api/rinovyx-customer-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-customer-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxCustomerRouter(unusedPool as never));
  return app;
}

describe("RINOVYX Lead and Customer API boundary", () => {
  it("rejects unauthenticated reads and writes", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxCustomerRouter(unusedPool as never));
    const listed = await request(app).get("/store/customers").query({ tenantId: "tenant-a" });
    const created = await request(app).post("/store/customers").query({ tenantId: "tenant-a" })
      .send({ recordType: "lead", name: "Prospect" });
    expect(listed.status).toBe(401);
    expect(created.status).toBe(401);
  });

  it("rejects invalid tenant selectors, filters and customer input before database access", async () => {
    const app = await authenticatedApp();
    const tenant = await request(app).get("/store/customers").query({ tenantId: " " });
    const filter = await request(app).get("/store/customers")
      .query({ tenantId: "tenant-a", recordType: "prospect" });
    const email = await request(app).post("/store/customers").query({ tenantId: "tenant-a" })
      .send({ recordType: "lead", name: "Prospect", email: "not-an-email" });
    const source = await request(app).post("/store/customers").query({ tenantId: "tenant-a" })
      .send({ recordType: "lead", name: "Prospect", source: "scraped" });
    const fields = await request(app).post("/store/customers").query({ tenantId: "tenant-a" })
      .send({ recordType: "lead", name: "Prospect", instagramMessages: [] });
    expect(tenant.status).toBe(400);
    expect(filter.status).toBe(400);
    expect(email.status).toBe(400);
    expect(source.status).toBe(400);
    expect(fields.status).toBe(400);
  });

  it("rejects malformed IDs, conversion bodies and archive states", async () => {
    const app = await authenticatedApp();
    const update = await request(app).patch("/store/customers/not-a-uuid")
      .query({ tenantId: "tenant-a" }).send({ name: "Changed" });
    const convert = await request(app).post("/store/customers/not-a-uuid/convert")
      .query({ tenantId: "tenant-a" }).send({});
    const archive = await request(app).patch("/store/customers/00000000-0000-4000-8000-000000000002/archive")
      .query({ tenantId: "tenant-a" }).send({ archived: "yes" });
    expect(update.status).toBe(400);
    expect(convert.status).toBe(400);
    expect(archive.status).toBe(400);
  });
});
