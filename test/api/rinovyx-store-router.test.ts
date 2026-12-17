import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createRinovyxStoreRouter } from "../../src/api/rinovyx-store-router.js";
import type { RinovyxSellerStoreCapabilityPort } from "../../src/core/rinovyx-seller-store-capability.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function authenticatedApp() {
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
  app.use(createRinovyxStoreRouter(unusedPool as never));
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



  it("delegates the profile read to the Core capability only after tenant authorization", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const profile = {
      id: "tenant-a",
      name: "Pilot Store",
      business_description: "Home-made goods",
      public_business_email: null,
      public_business_phone: null,
      website_url: null,
      timezone: "Asia/Tehran",
      currency_code: "IRR",
      currency_minor_unit_exponent: 0
    };
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => {
        order.push("core-profile-read");
        return profile;
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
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
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app).get("/store/profile").query({ tenantId: "tenant-a" });

    expect(response.status).toBe(200);
    expect(response.body.store).toMatchObject({ id: "tenant-a", name: "Pilot Store" });
    expect(sellerStoreCapability.readProfile).toHaveBeenCalledOnce();
    expect(order).toEqual(["membership-verified", "core-profile-read"]);
    expect(releaseCount).toBe(1);
  });


  it("delegates seller profile and storefront lifecycle writes to Core after authorization", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            status: "active",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          order.push("security-audit-written");
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      updateProfile: vi.fn(async (_transaction: unknown, _principal: unknown, updates: unknown) => {
        order.push("core-profile-updated");
        expect(updates).toEqual([{ field: "name", value: "Updated Pilot Store" }]);
        return true;
      }),
      readStorefront: vi.fn(async () => ({
        storefront_slug: "pilot-store",
        storefront_status: "draft",
        storefront_published_at: null
      })),
      configureStorefront: vi.fn(async () => {
        order.push("core-storefront-configured");
        return "updated" as const;
      }),
      publishStorefront: vi.fn(async () => {
        order.push("core-storefront-published");
        return { outcome: "published" as const, slug: "pilot-store" };
      }),
      unpublishStorefront: vi.fn(async () => {
        order.push("core-storefront-unpublished");
        return { updated: true, slug: "pilot-store" };
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-store-lifecycle-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const previousDomain = process.env.RINOVYX_BASE_DOMAIN;
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    try {
      const app = express();
      app.use((_request, response, next) => {
        response.locals.authenticatedPrincipal = principal;
        next();
      });
      app.use(express.json());
      app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

      const profile = await request(app).patch("/store/profile")
        .query({ tenantId: "tenant-a" }).send({ name: "Updated Pilot Store" });
      const readStorefront = await request(app).get("/store/storefront")
        .query({ tenantId: "tenant-a" });
      const configureStorefront = await request(app).patch("/store/storefront")
        .query({ tenantId: "tenant-a" }).send({ slug: "pilot-store" });
      const publishStorefront = await request(app).post("/store/storefront/publish")
        .query({ tenantId: "tenant-a" }).send({});
      const unpublishStorefront = await request(app).post("/store/storefront/unpublish")
        .query({ tenantId: "tenant-a" }).send({});

      expect(profile.status).toBe(200);
      expect(readStorefront.status).toBe(200);
      expect(configureStorefront.status).toBe(200);
      expect(publishStorefront.status).toBe(200);
      expect(unpublishStorefront.status).toBe(200);
      expect(sellerStoreCapability.updateProfile).toHaveBeenCalledOnce();
      expect(sellerStoreCapability.readStorefront).toHaveBeenCalledOnce();
      expect(sellerStoreCapability.configureStorefront).toHaveBeenCalledOnce();
      expect(sellerStoreCapability.publishStorefront).toHaveBeenCalledOnce();
      expect(sellerStoreCapability.unpublishStorefront).toHaveBeenCalledOnce();
      expect(order).toContain("security-audit-written");
      expect(order.filter(value => value === "security-audit-written")).toHaveLength(4);
      expect(releaseCount).toBe(5);
    } finally {
      if (previousDomain === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
      else process.env.RINOVYX_BASE_DOMAIN = previousDomain;
    }
  });

  it("delegates the product catalogue read to Core only after product.read authorization", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const product = {
      product_id: "00000000-0000-4000-8000-000000000101",
      name: "Handmade item",
      description: "Pilot catalogue item",
      sku: "HM-001",
      category_code: "decor_handicrafts_art",
      price_minor_units: "125000",
      stock_quantity: 4,
      availability_status: "active",
      archived_at: null,
      created_at: new Date("2026-12-16T08:00:00.000Z"),
      updated_at: new Date("2026-12-16T08:00:00.000Z"),
      currency_code: "IRR",
      currency_minor_unit_exponent: 0
    };
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null),
      readProducts: vi.fn(async (_transaction: unknown, _principal: unknown, includeArchived: boolean) => {
        order.push("core-catalogue-read");
        expect(includeArchived).toBe(false);
        return [product];
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-catalogue-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app).get("/store/products")
      .query({ tenantId: "tenant-a", includeArchived: "false" });

    expect(response.status).toBe(200);
    expect(response.body.products).toHaveLength(1);
    expect(response.body.products[0]).toMatchObject({
      productId: product.product_id,
      name: "Handmade item",
      price: "125000",
      currencyCode: "IRR"
    });
    expect(sellerStoreCapability.readProducts).toHaveBeenCalledOnce();
    expect(order).toEqual(["membership-verified", "core-catalogue-read"]);
    expect(releaseCount).toBe(1);
  });

  it("delegates product creation to Core after tenant, capacity, and currency checks", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("infinyx_get_active_merchant_suspension")) {
          order.push("suspension-checked");
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("FROM tenants WHERE id = $1 FOR UPDATE")) {
          order.push("store-locked");
          return { rows: [{
            id: "tenant-a",
            currency_code: "IRR",
            currency_minor_unit_exponent: 0
          }], rowCount: 1 };
        }
        if (sql.includes("SELECT count(*)::int AS active_count")) {
          order.push("capacity-checked");
          return { rows: [{ active_count: 0 }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          order.push("audit-written");
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null),
      readProducts: vi.fn(async () => []),
      readProductCreationContext: vi.fn(async () => {
        order.push("store-locked", "capacity-checked");
        return {
          outcome: "ready",
          currency_code: "IRR",
          currency_minor_unit_exponent: 0,
          active_product_count: 0
        };
      }),
      createProduct: vi.fn(async (_transaction: unknown, _principal: unknown, productId: string, product: {
        name: string; description: string | null; sku: string | null;
        categoryCode: string | null; priceMinorUnits: string; stockQuantity: number | null;
      }, activeProductLimit: number) => {
        expect(activeProductLimit).toBeGreaterThan(0);
        order.push("core-product-created");
        expect(productId).toMatch(/^[0-9a-f-]{36}$/iu);
        expect(product).toEqual({
          name: "Handmade item",
          description: "Pilot listing",
          sku: "HM-001",
          categoryCode: "decor_handicrafts_art",
          priceMinorUnits: "125000",
          stockQuantity: 2
        });
        return "created";
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-product-create-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app)
      .post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({
        name: "Handmade item",
        description: "Pilot listing",
        sku: "HM-001",
        price: "125000",
        categoryCode: "decor_handicrafts_art",
        stockQuantity: 2
      });

    expect(response.status).toBe(201);
    expect(response.body.productId).toMatch(/^[0-9a-f-]{36}$/iu);
    expect(sellerStoreCapability.createProduct).toHaveBeenCalledOnce();
    expect(order).toEqual([
      "membership-verified",
      "suspension-checked",
      "store-locked",
      "capacity-checked",
      "core-product-created",
      "audit-written"
    ]);
    expect(releaseCount).toBe(1);
  });

  it("delegates product archiving to Core after authorization and product locking", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("infinyx_get_active_merchant_suspension")) {
          order.push("suspension-checked");
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("SELECT id FROM tenants WHERE id = $1 FOR UPDATE")) {
          order.push("store-locked");
          return { rows: [{ id: "tenant-a" }], rowCount: 1 };
        }
        if (sql.includes("SELECT archived_at FROM products")) {
          order.push("product-locked");
          return { rows: [{ archived_at: null }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          order.push("audit-written");
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null),
      readProducts: vi.fn(async () => []),
      archiveProduct: vi.fn(async (_transaction: unknown, _principal: unknown, productId: string, archived: boolean, activeProductLimit: number) => {
        order.push("store-locked", "product-locked", "core-product-archive");
        expect(productId).toBe("00000000-0000-4000-8000-000000000101");
        expect(archived).toBe(true);
        expect(activeProductLimit).toBeGreaterThan(0);
        return "updated" as const;
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-product-archive-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000101/archive")
      .query({ tenantId: "tenant-a" })
      .send({ archived: true });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "archived" });
    expect(sellerStoreCapability.archiveProduct).toHaveBeenCalledOnce();
    expect(order).toEqual([
      "membership-verified",
      "suspension-checked",
      "store-locked",
      "product-locked",
      "core-product-archive",
      "audit-written"
    ]);
    expect(releaseCount).toBe(1);
  });

  it("delegates product updates to Core only after product.update authorization", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("infinyx_get_active_merchant_suspension")) {
          order.push("suspension-checked");
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          order.push("audit-written");
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null),
      readProducts: vi.fn(async () => []),
      updateProduct: vi.fn(async (_transaction: unknown, _principal: unknown, productId: string, updates: readonly { field: string; value: string | null }[]) => {
        order.push("core-product-update");
        expect(productId).toBe("00000000-0000-4000-8000-000000000101");
        expect(updates).toEqual([{ field: "name", value: "Updated handmade item" }]);
        return true;
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-product-update-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000101")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Updated handmade item" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "updated" });
    expect(sellerStoreCapability.updateProduct).toHaveBeenCalledOnce();
    expect(order.indexOf("membership-verified")).toBeLessThan(order.indexOf("core-product-update"));
    expect(order).toEqual(["membership-verified", "suspension-checked", "core-product-update", "audit-written"]);
    expect(releaseCount).toBe(1);
  });

  it("reads currency precision through Core before converting a product price update", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("infinyx_get_active_merchant_suspension")) {
          order.push("suspension-checked");
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          order.push("audit-written");
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProductCurrencyExponent: vi.fn(async () => {
        order.push("core-currency-read");
        return 0;
      }),
      updateProduct: vi.fn(async (_transaction: unknown, _principal: unknown, productId: string, updates: readonly { field: string; value: string | null }[]) => {
        order.push("core-product-update");
        expect(productId).toBe("00000000-0000-4000-8000-000000000101");
        expect(updates).toEqual([{ field: "priceMinorUnits", value: "125000" }]);
        return true;
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-product-price-update-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000101")
      .query({ tenantId: "tenant-a" })
      .send({ price: "125000" });

    expect(response.status).toBe(200);
    expect(sellerStoreCapability.readProductCurrencyExponent).toHaveBeenCalledOnce();
    expect(sellerStoreCapability.updateProduct).toHaveBeenCalledOnce();
    expect(order).toEqual([
      "membership-verified",
      "suspension-checked",
      "core-currency-read",
      "core-product-update",
      "audit-written"
    ]);
    expect(releaseCount).toBe(1);
  });

  it("does not delegate product updates for a viewer without product.update permission", async () => {
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "viewer",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null),
      readProducts: vi.fn(async () => []),
      updateProduct: vi.fn(async () => true)
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-viewer-product-update-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000101")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Unauthorized update" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(sellerStoreCapability.updateProduct).not.toHaveBeenCalled();
    expect(releaseCount).toBe(1);
  });

  it("never invokes the Core capability when tenant membership is missing", async () => {
    let connectCount = 0;
    const tenantStatements: string[] = [];
    const auditStatements: string[] = [];
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null)
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const pool = {
      async connect() {
        connectCount += 1;
        if (connectCount === 1) {
          return {
            async query(sql: string) {
              tenantStatements.push(sql);
              if (sql.includes("infinyx_get_current_tenant_membership")) {
                return { rows: [], rowCount: 0 };
              }
              return { rows: [], rowCount: 1 };
            },
            release() {}
          };
        }
        return {
          async query(sql: string) {
            auditStatements.push(sql);
            if (sql.includes("INSERT INTO security_audit_events")) {
              return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
            }
            return { rows: [], rowCount: 1 };
          },
          release() {}
        };
      },
      async query() { return { rows: [], rowCount: 0 }; }
    };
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
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app).get("/store/profile").query({ tenantId: "tenant-a" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(sellerStoreCapability.readProfile).not.toHaveBeenCalled();
    expect(tenantStatements.at(-1)).toBe("ROLLBACK");
    expect(auditStatements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("rejects unsupported product image media types before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "text/html")
      .send("<script>alert(1)</script>");
    expect(response.status).toBe(415);
    expect(response.body).toEqual({ error: "unsupported_product_image_type" });
  });



  it("accepts a structurally valid PNG before failing closed on unconfirmed storage", async () => {
    const previous = process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    try {
      const app = await authenticatedApp();
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
        "base64"
      );
      const response = await request(app)
        .post("/store/products/00000000-0000-4000-8000-000000000002/image")
        .query({ tenantId: "tenant-a" })
        .set("Content-Type", "image/png")
        .send(png);
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "private_object_storage_unavailable" });
    } finally {
      if (previous === undefined) delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
      else process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED = previous;
    }
  });

  it("rejects a PNG with a corrupted chunk checksum", async () => {
    const app = await authenticatedApp();
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
      "base64"
    );
    png[png.length - 13] ^= 0xff;
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(png);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_product_image_content" });
  });

  it("returns 413 when a product image exceeds the five-megabyte request ceiling", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(Buffer.alloc(5 * 1024 * 1024 + 1));
    expect(response.status).toBe(413);
    expect(response.body).toEqual({ error: "product_image_too_large" });
  });

  it("rejects image payloads whose bytes do not match an allowed image format", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(Buffer.from("not-a-png-image"));
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_product_image_content" });
  });


  it("fails closed until private object storage is explicitly attested", async () => {
    const previous = process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    try {
      const app = await authenticatedApp();
      const response = await request(app)
        .get("/store/products/00000000-0000-4000-8000-000000000002/image")
        .query({ tenantId: "tenant-a" });
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "private_object_storage_unavailable" });
    } finally {
      if (previous === undefined) delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
      else process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED = previous;
    }
  });

  it("rejects unauthenticated product image reads and uploads", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxStoreRouter(unusedPool as never));
    const productId = "00000000-0000-4000-8000-000000000002";
    const read = await request(app).get(`/store/products/${productId}/image`).query({ tenantId: "tenant-a" });
    const upload = await request(app).post(`/store/products/${productId}/image`)
      .query({ tenantId: "tenant-a" }).set("Content-Type", "image/png").send(Buffer.from("invalid"));
    const unsupportedUpload = await request(app).post(`/store/products/${productId}/image`)
      .query({ tenantId: "tenant-a" }).set("Content-Type", "text/html").send("<script>not-an-image</script>");
    expect(read.status).toBe(401);
    expect(upload.status).toBe(401);
    expect(unsupportedUpload.status).toBe(401);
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
    const invalidCategoryOnCreate = await request(app)
      .post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: "10.00", categoryCode: "miscellaneous" });
    const invalidCategoryOnUpdate = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000002")
      .query({ tenantId: "tenant-a" })
      .send({ categoryCode: "miscellaneous" });

    expect(price.status).toBe(400);
    expect(price.body).toEqual({ error: "invalid_product_fields" });
    expect(malformedId.status).toBe(400);
    expect(malformedId.body).toEqual({ error: "invalid_product_id" });
    expect(invalidCategoryOnCreate.status).toBe(400);
    expect(invalidCategoryOnCreate.body).toEqual({ error: "invalid_product_fields" });
    expect(invalidCategoryOnUpdate.status).toBe(400);
    expect(invalidCategoryOnUpdate.body).toEqual({ error: "invalid_product_category" });
  });

  it("rejects invalid inventory quantities during product creation", async () => {
    const app = await authenticatedApp();
    const fractional = await request(app).post("/store/products").query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: "10.00", categoryCode: "apparel", stockQuantity: 1.5 });
    const negative = await request(app).post("/store/products").query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: "10.00", categoryCode: "apparel", stockQuantity: -1 });
    const oversized = await request(app).post("/store/products").query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: "10.00", categoryCode: "apparel", stockQuantity: 2147483648 });
    expect(fractional.status).toBe(400);
    expect(negative.status).toBe(400);
    expect(oversized.status).toBe(400);
  });

  it("accepts the separate apparel and bags/shoes categories", async () => {
    const app = await authenticatedApp();
    const apparel = await request(app).post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Shirt", price: "10.00", categoryCode: "apparel" });
    const bagsShoes = await request(app).post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Shoes", price: "10.00", categoryCode: "bags_shoes" });
    const updateApparel = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000002")
      .query({ tenantId: "tenant-a" }).send({ categoryCode: "apparel" });
    const updateBagsShoes = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000003")
      .query({ tenantId: "tenant-a" }).send({ categoryCode: "bags_shoes" });
    expect(apparel.status).toBe(503);
    expect(bagsShoes.status).toBe(503);
    expect(updateApparel.status).toBe(503);
    expect(updateBagsShoes.status).toBe(503);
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

  it("fails closed for seller-store reads when the Core capability is unavailable after tenant authorization", async () => {
    const client = {
      async query<Row>(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            status: "active",
            generation: 1,
            version: "1"
          } as Row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {}
    };
    const pool = {
      connect: async () => client,
      async query<Row>() { return { rows: [] as Row[], rowCount: 0 }; }
    };
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-store-core-unavailable-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never));

    const previousDomain = process.env.RINOVYX_BASE_DOMAIN;
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    try {
      const tenant = { tenantId: "tenant-a" };
      const productId = "00000000-0000-4000-8000-000000000002";
      const responses = await Promise.all([
        request(app).get("/store/profile").query(tenant),
        request(app).get("/store/products").query(tenant),
        request(app).post("/store/products").query(tenant)
          .send({ name: "New item", price: "125000", categoryCode: "apparel", stockQuantity: 1 }),
        request(app).get("/store/storefront").query(tenant),
        request(app).patch("/store/profile").query(tenant).send({ name: "Updated Store" }),
        request(app).patch(`/store/products/${productId}`).query(tenant).send({ name: "Updated Product" }),
        request(app).patch(`/store/products/${productId}/archive`).query(tenant).send({ archived: true }),
        request(app).patch("/store/storefront").query(tenant).send({ slug: "pilot-store" }),
        request(app).post("/store/storefront/publish").query(tenant).send({}),
        request(app).post("/store/storefront/unpublish").query(tenant).send({})
      ]);

      for (const response of responses) {
        expect(response.status).toBe(503);
        expect(response.body).toEqual({ error: "seller_store_capability_unavailable" });
      }
    } finally {
      if (previousDomain === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
      else process.env.RINOVYX_BASE_DOMAIN = previousDomain;
    }
  });

});
