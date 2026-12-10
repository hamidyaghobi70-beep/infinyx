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

function createCampaignPool(channel: "instagram" | "facebook" = "instagram") {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  let status = "draft";
  let contentDraft = "متن پیش‌نویس";
  const campaignRow = () => ({
    campaign_id: campaignId, name: "کمپین آزمایشی", objective: "افزایش درخواست واجد شرایط",
    channel, status, source_code: "ABC12345DEF6", content_draft: contentDraft,
    starts_at: null, ends_at: null, created_at: "2026-12-08T00:00:00.000Z",
    updated_at: "2026-12-08T00:00:00.000Z"
  });
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("FROM tenant_memberships")) {
        return { rows: [{ membership_id: "00000000-0000-4000-8000-000000000020", role: "manager", generation: 1, version: "1" }], rowCount: 1 };
      }
      if (sql.includes("FROM marketing_campaigns") || sql.includes("INSERT INTO marketing_campaigns") || sql.includes("UPDATE marketing_campaigns")) {
        if (sql.includes("UPDATE marketing_campaigns")) {
          if (sql.includes("SET content_draft = $3")) contentDraft = String(values[2] ?? contentDraft);
          else status = String(values[4] ?? status);
        }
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
    expect(calls.some(call => /rinovyx_merchant_service_suspensions|rinovyx-service:/u.test(call.sql))).toBe(false);

    const generated = await request(app)
      .post("/marketing/campaigns/" + created.body.campaign.campaignId + "/generate-draft")
      .query({ tenantId })
      .send({});
    expect(generated.status).toBe(200);
    expect(generated.body.generation).toBe("local-template");
    expect(calls.some(call => /rinovyx_merchant_service_suspensions|rinovyx-service:/u.test(call.sql))).toBe(false);

    const activated = await request(app)
      .patch("/marketing/campaigns/" + created.body.campaign.campaignId)
      .query({ tenantId })
      .send({ status: "active" });

    expect(activated.status).toBe(200);
    expect(activated.body.campaign.status).toBe("active");
    expect(calls.some(call => call.sql.includes("UPDATE marketing_campaigns"))).toBe(true);
    expect(calls.some(call => /rinovyx_merchant_service_suspensions|rinovyx-service:/u.test(call.sql))).toBe(false);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });

  it("creates a Facebook campaign draft without publishing it", async () => {
    const { pool } = createCampaignPool("facebook");
    const app = await appWithPool(pool);
    const created = await request(app).post("/marketing/campaigns").query({ tenantId })
      .send({ name: "کمپین فیسبوک", objective: "معرفی محصول", channel: "facebook" });

    expect(created.status).toBe(201);
    expect(created.body.campaign.channel).toBe("facebook");

    const generated = await request(app)
      .post("/marketing/campaigns/" + created.body.campaign.campaignId + "/generate-draft")
      .query({ tenantId })
      .send({});
    expect(generated.status).toBe(200);
    expect(generated.body.campaign.contentDraft).toContain("معرفی محصول");
    expect(generated.body.campaign.contentDraft).toContain("لینک رسمی محصول");
    expect(generated.body.generation).toBe("local-template");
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
