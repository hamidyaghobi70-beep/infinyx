import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxStoreRouter } from "../../src/api/rinovyx-store-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function authenticatedApp(pool: unknown = unusedPool) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-store-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxStoreRouter(pool as never));
  return app;
}

describe("RINOVYX Store API boundary", () => {
  it("rejects unauthenticated profile and product requests", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxStoreRouter(unusedPool as never));

    const profile = await request(app).get("/store/profile").query({ tenantId: "tenant-a" });
    const products = await request(app).get("/store/products").query({ tenantId: "tenant-a" });
    const create = await request(app).post("/store/products").query({ tenantId: "tenant-a" }).send({
      name: "Item",
      price: "10.00"
    });

    expect(profile.status).toBe(401);
    expect(products.status).toBe(401);
    expect(create.status).toBe(401);
  });

  it("rejects malformed tenant selectors before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app).get("/store/products").query({ tenantId: " " });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_tenant_selector" });
  });

  it("rejects client-supplied currency precision and unknown profile fields", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ currencyMinorUnitExponent: 2 });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_store_profile_fields" });
  });

  it("rejects unsupported Store currency codes before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ currencyCode: "XXX" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_store_currency" });
  });

  it("validates public contact details and IANA timezone before database access", async () => {
    const app = await authenticatedApp();

    const email = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ publicBusinessEmail: "not-an-email" });
    const timezone = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ timezone: "Not/A_Timezone" });
    const website = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ websiteUrl: "javascript:alert(1)" });

    expect(email.status).toBe(400);
    expect(email.body).toEqual({ error: "invalid_public_business_email" });
    expect(timezone.status).toBe(400);
    expect(timezone.body).toEqual({ error: "invalid_store_timezone" });
    expect(website.status).toBe(400);
    expect(website.body).toEqual({ error: "invalid_website_url" });
  });

  it("requires decimal-string prices and rejects malformed product identifiers", async () => {
    const app = await authenticatedApp();

    const price = await request(app)
      .post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: 10.5 });
    const malformedId = await request(app)
      .patch("/store/products/not-a-uuid")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Updated item" });

    expect(price.status).toBe(400);
    expect(price.body).toEqual({ error: "invalid_product_fields" });
    expect(malformedId.status).toBe(400);
    expect(malformedId.body).toEqual({ error: "invalid_product_id" });
  });

  it("blocks product creation during merchant suspension before any product write", async () => {
    const statements: string[] = [];
    const client = { query: async (sql: string) => {
      statements.push(sql);
      if (sql.includes("FROM tenant_memberships")) return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      if (sql.includes("FROM rinovyx_merchant_service_suspensions")) return { rows: [{ suspension_id: "00000000-0000-4000-8000-000000000050" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }, release: () => undefined };
    const app = await authenticatedApp({ connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) });
    const response = await request(app).post("/store/products").query({ tenantId: "00000000-0000-4000-8000-000000000010" }).send({ name: "محصول جدید", price: "100" });
    const update = await request(app).patch("/store/products/00000000-0000-4000-8000-000000000002")
      .query({ tenantId: "00000000-0000-4000-8000-000000000010" }).send({ price: "120" });
    const restore = await request(app).patch("/store/products/00000000-0000-4000-8000-000000000002/archive")
      .query({ tenantId: "00000000-0000-4000-8000-000000000010" }).send({ archived: false });
    expect(response.status).toBe(423);
    expect(update.status).toBe(423);
    expect(restore.status).toBe(423);
    expect(response.body).toEqual({ error: "merchant_services_suspended" });
    expect(statements.some(sql => sql.includes("INSERT INTO products"))).toBe(false);
    expect(statements.some(sql => sql.includes("UPDATE products"))).toBe(false);
    expect(statements.some(sql => sql === "ROLLBACK")).toBe(true);
  });

  it("rejects invalid archive states and unsupported list filters", async () => {
    const app = await authenticatedApp();

    const archive = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000002/archive")
      .query({ tenantId: "tenant-a" })
      .send({ archived: "yes" });
    const list = await request(app)
      .get("/store/products")
      .query({ tenantId: "tenant-a", includeArchived: "sometimes" });

    expect(archive.status).toBe(400);
    expect(archive.body).toEqual({ error: "invalid_archive_state" });
    expect(list.status).toBe(400);
    expect(list.body).toEqual({ error: "invalid_include_archived" });
  });
});
