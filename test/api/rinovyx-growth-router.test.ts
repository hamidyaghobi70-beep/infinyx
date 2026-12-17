import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxGrowthRouter } from "../../src/api/rinovyx-growth-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const productId = "00000000-0000-4000-8000-000000000002";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
    subject: "rinovyx-growth-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxGrowthRouter(unusedPool as never));
  return app;
}

describe("RINOVYX Growth API boundary", () => {
  it("delegates attribution, referral and link reads to Core and preserves API response mapping", async () => {
    const statements: string[] = [];
    const client = {
      query: async (sql: string) => {
        statements.push(sql);
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client, query: async (sql: string) => client.query(sql) };
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-growth-read-core-success", userId: "00000000-0000-4000-8000-000000000001"
    });
    const invoked: string[] = [];
    const capability = {
      readAttribution: async () => { invoked.push("attribution"); return [{ channel: "seller_social", landing_views: "12", unique_visitors: "9" }]; },
      readReferrals: async () => { invoked.push("referrals"); return [{ link_id: "00000000-0000-4000-8000-000000000031", link_code: "ABC123", conversions: "2", latest_conversion_at: "2026-12-16T10:00:00.000Z" }]; },
      readLinks: async () => { invoked.push("links"); return { slug: "shop", rows: [{ link_id: "00000000-0000-4000-8000-000000000031", link_code: "ABCDEF0123456789ABCDEF01", link_kind: "seller_invite" as const, channel: "seller_referral" as const, product_id: null, campaign_code: null, disabled_at: null, expires_at: null, created_at: "2026-12-16T10:00:00.000Z" }] }; }
    };
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(express.json());
    app.use(createRinovyxGrowthRouter(pool as never, capability as never));
    const previous = process.env.RINOVYX_BASE_DOMAIN;
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.test";
    try {
      const tenant = "00000000-0000-4000-8000-000000000010";
      const attribution = await request(app).get("/growth/attribution").query({ tenantId: tenant });
      const referrals = await request(app).get("/growth/referrals").query({ tenantId: tenant });
      const links = await request(app).get("/growth/links").query({ tenantId: tenant });
      expect(attribution.status).toBe(200);
      expect(attribution.body.channels).toEqual([{ channel: "seller_social", landingViews: "12", uniqueVisitors: "9" }]);
      expect(referrals.status).toBe(200);
      expect(referrals.body.referrals[0]).toMatchObject({ code: "ABC123", successfulSellerSignups: "2" });
      expect(links.status).toBe(200);
      expect(links.body.links[0]).toMatchObject({ code: "ABCDEF0123456789ABCDEF01", kind: "seller_invite", channel: "seller_referral" });
      expect(links.body.links[0].url).toContain("rinovyx.test");
      expect(invoked).toEqual(["attribution", "referrals", "links"]);
      expect(statements.some(sql =>
        /rinovyx_growth_attribution_events|rinovyx_seller_referral_conversions|FROM rinovyx_growth_links/.test(sql)
      )).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
      else process.env.RINOVYX_BASE_DOMAIN = previous;
    }
  });

  it("fails closed for Core-owned growth reads when the capability is absent", async () => {
    const statements: string[] = [];
    const client = {
      query: async (sql: string, values?: readonly unknown[]) => {
        statements.push(sql);
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release: () => undefined
    };
    const pool = {
      connect: async () => client,
      query: async (sql: string, values?: readonly unknown[]) => client.query(sql, values)
    };
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-growth-read-no-core", userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(express.json());
    app.use(createRinovyxGrowthRouter(pool as never));
    const response = await request(app).get("/growth/attribution")
      .query({ tenantId: "00000000-0000-4000-8000-000000000010" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "tenant_service_unavailable" });
    expect(statements.some(sql => sql.includes("rinovyx_growth_attribution_events"))).toBe(false);
  });




  it("requires authentication and a valid tenant selector for channel attribution reports", async () => {
    const unauthenticated = express();
    unauthenticated.use(express.json());
    unauthenticated.use(createRinovyxGrowthRouter(unusedPool as never));
    const denied = await request(unauthenticated).get("/growth/attribution").query({ tenantId: "tenant-a" });
    const deniedReferrals = await request(unauthenticated).get("/growth/referrals").query({ tenantId: "tenant-a" });
    const authenticated = await authenticatedApp();
    const malformedTenant = await request(authenticated).get("/growth/attribution").query({ tenantId: " " });
    const malformedReferralTenant = await request(authenticated).get("/growth/referrals").query({ tenantId: " " });
    expect(denied.status).toBe(401);
    expect(deniedReferrals.status).toBe(401);
    expect(malformedTenant.status).toBe(400);
    expect(malformedReferralTenant.status).toBe(400);
  });

  it("requires authentication and a valid tenant selector for QR retrieval", async () => {
    const unauthenticated = express();
    unauthenticated.use(express.json());
    unauthenticated.use(createRinovyxGrowthRouter(unusedPool as never));
    const denied = await request(unauthenticated)
      .get("/growth/links/00000000-0000-4000-8000-000000000001/qr")
      .query({ tenantId: "tenant-a" });

    const authenticated = await authenticatedApp();
    const malformedTenant = await request(authenticated)
      .get("/growth/links/00000000-0000-4000-8000-000000000001/qr")
      .query({ tenantId: " " });
    expect(denied.status).toBe(401);
    expect(malformedTenant.status).toBe(400);
  });

  it("rejects unauthenticated link listing and creation", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxGrowthRouter(unusedPool as never));
    const list = await request(app).get("/growth/links").query({ tenantId: "tenant-a" });
    const create = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "store", channel: "seller_social" });
    expect(list.status).toBe(401);
    expect(create.status).toBe(401);
  });

  it("rejects malformed tenant selectors before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app).get("/growth/links").query({ tenantId: " " });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_tenant_selector" });
  });

  it("rejects unknown fields, direct attribution and malformed targets", async () => {
    const app = await authenticatedApp();
    const unknown = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "store", channel: "seller_social", arbitrary: true });
    const direct = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "store", channel: "direct" });
    const product = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "product", channel: "seller_social", productId: "not-a-uuid" });
    const wrongCustomerChannel = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "customer_invite", channel: "seller_referral" });
    const wrongSellerChannel = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
      .send({ kind: "seller_invite", channel: "customer_referral" });
    expect(unknown.status).toBe(400);
    expect(direct.status).toBe(400);
    expect(product.status).toBe(400);
    expect(wrongCustomerChannel.status).toBe(400);
    expect(wrongSellerChannel.status).toBe(400);
  });

  it("fails closed when the public storefront domain is not configured", async () => {
    const app = await authenticatedApp();
    const previous = process.env.RINOVYX_BASE_DOMAIN;
    delete process.env.RINOVYX_BASE_DOMAIN;
    try {
      const response = await request(app).post("/growth/links").query({ tenantId: "tenant-a" })
        .send({ kind: "store", channel: "seller_social" });
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "growth_links_not_configured" });
    } finally {
      if (previous === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
      else process.env.RINOVYX_BASE_DOMAIN = previous;
    }
  });

  it("only creates product growth links for active products with available stock", async () => {
    const statements: string[] = [];
    const client = {
      query: async (sql: string, values?: readonly unknown[]) => {
        statements.push(sql);
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("SELECT storefront_slug, storefront_status FROM tenants")) {
          return { rows: [{ storefront_slug: "shop", storefront_status: "published" }], rowCount: 1 };
        }
        if (sql.includes("FROM products WHERE tenant_id")) {
          return { rows: [{ product_id: productId }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO rinovyx_growth_links")) {
          return { rows: [{
            link_id: "00000000-0000-4000-8000-000000000031",
            link_code: "ABCDEF0123456789ABCDEF01",
            link_kind: "product",
            channel: "seller_social",
            product_id: productId,
            campaign_code: null,
            disabled_at: null,
            expires_at: null,
            created_at: new Date("2026-12-13T00:00:00.000Z")
          }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release: () => undefined
    };
    const pool = {
      connect: async () => client,
      query: async (sql: string, values?: readonly unknown[]) => client.query(sql, values)
    };
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-growth-product-link-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxGrowthRouter(pool as never));
    const previous = process.env.RINOVYX_BASE_DOMAIN;
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.test";
    try {
      const response = await request(app).post("/growth/links").query({ tenantId: "00000000-0000-4000-8000-000000000010" })
        .send({ kind: "product", channel: "seller_social", productId });
      expect(response.status, JSON.stringify({ body: response.body, statements })).toBe(201);
      const productQuery = statements.find(sql => sql.includes("FROM products WHERE tenant_id"));
      expect(productQuery).toContain("archived_at IS NULL");
      expect(productQuery).toContain("availability_status = 'active'");
      expect(productQuery).toContain("stock_quantity IS NULL OR stock_quantity > 0");
    } finally {
      if (previous === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
      else process.env.RINOVYX_BASE_DOMAIN = previous;
    }
  });

});
