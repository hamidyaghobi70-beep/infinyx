import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxMarketingRouter } from "../../src/api/rinovyx-marketing-router.js";
import { evaluateTenantPermission } from "../../src/security/tenant-authorization.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unavailablePool = {
  connect: async () => { throw new Error("Database is intentionally unavailable in this boundary test."); },
  query: async () => { throw new Error("Database is intentionally unavailable in this boundary test."); }
};


const tenantId = "00000000-0000-4000-8000-000000000010";
const campaignId = "00000000-0000-4000-8000-000000000030";

function createCampaignPool(activeSuspension = false) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  let status = "draft";
  const campaignRow = () => ({
    campaign_id: campaignId, name: "کمپین آزمایشی", objective: "افزایش درخواست واجد شرایط",
    channel: "instagram", status, source_code: "ABC12345DEF6", content_draft: "متن پیش‌نویس",
    starts_at: null, ends_at: null, created_at: "2026-12-08T00:00:00.000Z",
    updated_at: "2026-12-08T00:00:00.000Z"
  });
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("pg_advisory_xact_lock")) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_merchant_service_suspensions")) {
        return {
          rows: activeSuspension ? [{ suspension_id: "00000000-0000-4000-8000-000000000050" }] : [],
          rowCount: activeSuspension ? 1 : 0
        };
      }
      if (sql.includes("FROM tenant_memberships")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM marketing_campaigns") || sql.includes("INSERT INTO marketing_campaigns") || sql.includes("UPDATE marketing_campaigns")) {
        if (sql.includes("UPDATE marketing_campaigns")) status = String(values[4] ?? status);
        return { rows: [campaignRow()], rowCount: 1 };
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
    issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
    subject: "rinovyx-marketing-api-test", userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
  app.use(express.json());
  app.use(createRinovyxMarketingRouter(pool as never));
  return app;
}

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-marketing-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxMarketingRouter(unavailablePool as never));
  return app;
}

describe("RINOVYX marketing campaign API boundary", () => {
  it("rejects unauthenticated campaign access", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxMarketingRouter(unavailablePool as never));

    const response = await request(app).get("/marketing/campaigns").query({ tenantId: "tenant-a" });
    expect(response.status).toBe(401);
  });

  it("accepts ordinary tenant identifiers and reaches the protected persistence boundary", async () => {
    const app = await authenticatedApp();
    const response = await request(app).get("/marketing/campaigns").query({ tenantId: "tenant-a" });

    // The test pool deliberately fails on connect; 503 proves input validation
    // did not incorrectly reject ordinary letters or digits before authorization.
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "tenant_service_unavailable" });
  });

  it("rejects malformed campaign bodies before database access", async () => {
    const app = await authenticatedApp();
    const missingName = await request(app).post("/marketing/campaigns")
      .query({ tenantId: "tenant-a" })
      .send({ objective: "Increase qualified enquiries", channel: "instagram" });
    const unsupportedChannel = await request(app).post("/marketing/campaigns")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Spring", objective: "Increase qualified enquiries", channel: "scraped-social" });

    expect(missingName.status).toBe(400);
    expect(unsupportedChannel.status).toBe(400);
  });


  it("creates a tenant-scoped draft campaign and activates only its internal tracking state", async () => {
    const { pool, calls } = createCampaignPool();
    const app = await appWithPool(pool);
    const created = await request(app).post("/marketing/campaigns").query({ tenantId })
      .send({
        name: "کمپین آزمایشی",
        objective: "افزایش درخواست واجد شرایط",
        channel: "instagram",
        contentDraft: "متن پیشنهادی؛ انتشار فقط پس از تأیید فروشگاه"
      });

    expect(created.status).toBe(201);
    expect(created.body.campaign.status).toBe("draft");
    expect(created.body.campaign.sourceCode).toMatch(/^[A-Z0-9]{12}$/u);
    const insert = calls.find(call => call.sql.includes("INSERT INTO marketing_campaigns"));
    expect(insert?.values[1]).toBe(tenantId);
    expect(calls.some(call => call.sql.includes("INSERT INTO security_audit_events"))).toBe(true);

    const activated = await request(app)
      .patch("/marketing/campaigns/" + created.body.campaign.campaignId)
      .query({ tenantId })
      .send({ status: "active" });

    expect(activated.status).toBe(200);
    expect(activated.body.campaign.status).toBe("active");
    expect(calls.some(call => call.sql.includes("UPDATE marketing_campaigns"))).toBe(true);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });

  it("blocks campaign creation and activation while merchant growth services are suspended", async () => {
    const createFixture = createCampaignPool(true);
    const createApp = await appWithPool(createFixture.pool);
    const created = await request(createApp).post("/marketing/campaigns").query({ tenantId })
      .send({
        name: "Must remain blocked",
        objective: "Suspension regression",
        channel: "instagram",
        contentDraft: "Must not be persisted"
      });

    expect(created.status).toBe(423);
    expect(created.body).toEqual({ error: "merchant_services_suspended" });
    expect(createFixture.calls.some(call => call.sql.includes("INSERT INTO marketing_campaigns"))).toBe(false);

    const activateFixture = createCampaignPool(true);
    const activateApp = await appWithPool(activateFixture.pool);
    const activated = await request(activateApp)
      .patch("/marketing/campaigns/" + campaignId)
      .query({ tenantId })
      .send({ status: "active" });

    expect(activated.status).toBe(423);
    expect(activated.body).toEqual({ error: "merchant_services_suspended" });
    expect(activateFixture.calls.some(call => call.sql.includes("UPDATE marketing_campaigns"))).toBe(false);
  });

  it("defines marketing permissions for operational roles and denies viewers", () => {
    expect(evaluateTenantPermission("owner", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("admin", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("manager", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("editor", "marketing.manage")).toBe(true);
    expect(evaluateTenantPermission("viewer", "marketing.read")).toBe(true);
    expect(evaluateTenantPermission("viewer", "marketing.manage")).toBe(false);
  });
});
