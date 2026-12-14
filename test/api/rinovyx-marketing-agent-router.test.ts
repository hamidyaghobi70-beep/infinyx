import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxMarketingAgentRouter } from "../../src/api/rinovyx-marketing-agent-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

// V1 analysis and recovery are read-only capabilities of the single Smart Marketing Agent.

const productId = "00000000-0000-4000-8000-000000000001";
const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";

const unavailablePool = {
  connect: async () => { throw new Error("Database is intentionally unavailable in this boundary test."); },
  query: async () => { throw new Error("Database is intentionally unavailable in this boundary test."); }
};

function createMarketingPool(
  role: "owner" | "manager" | "viewer" = "manager",
  allowedTenantId = tenantId,
  categoryCode: string | null = "apparel",
  attributedOrderCounts: readonly [number, number] = [1, 2],
  convertedLeadCount = 2
) {
  const statements: string[] = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      statements.push(sql);
      if (sql.includes("FROM tenant_memberships")) {
        const matchesTenant = values?.[0] === allowedTenantId;
        return {
          rows: matchesTenant ? [{
            membership_id: "00000000-0000-4000-8000-000000000020",
            role,
            generation: 1,
            version: "1"
          }] : [],
          rowCount: matchesTenant ? 1 : 0
        };
      }
      if (sql.includes("FROM tenants t JOIN products p")) {
        return {
          rows: [{
            store_name: "فروشگاه آزمایشی",
            business_description: "فروش محصولات کاربردی",
            website_url: null,
            product_name: "محصول آزمایشی",
            product_description: "توضیحات معتبر و کافی برای معرفی محصول آزمایشی",
            category_code: categoryCode,
            price_minor_units: "1250000",
            currency_code: "IRR"
          }],
          rowCount: 1
        };
      }
      if (sql.includes("WITH campaign_scope AS")) {
        return {
          rows: [{
            campaign_id: "00000000-0000-4000-8000-000000000030",
            name: "برنامه تبلیغاتی آزمایشی",
            channel: "instagram",
            status: "active",
            source_code: "ABC12345",
            lead_count: "4",
            customer_count: "2",
            converted_lead_count: String(convertedLeadCount),
            order_count: String(attributedOrderCounts[0]),
            recorded_order_value: "1250000",
            currency_code: "IRR",
            currency_minor_unit_exponent: 0
          }, {
            campaign_id: "00000000-0000-4000-8000-000000000030",
            name: "برنامه تبلیغاتی آزمایشی",
            channel: "instagram",
            status: "active",
            source_code: "ABC12345",
            lead_count: "4",
            customer_count: "2",
            order_count: String(attributedOrderCounts[1]),
            recorded_order_value: "2500",
            currency_code: "USD",
            currency_minor_unit_exponent: 2
          }],
          rowCount: 2
        };
      }
      if (sql.includes("INSERT INTO security_audit_events")) {
        return {
          rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }],
          rowCount: 1
        };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return {
    pool: {
      connect: async () => client,
      query: async (sql: string, values?: readonly unknown[]) => client.query(sql, values)
    },
    statements
  };
}

async function createApp(pool: unknown) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-marketing-agent-test",
    userId
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxMarketingAgentRouter(pool as never));
  return app;
}

describe("RINOVYX marketing agent API boundary", () => {
  it("rejects unauthenticated campaign performance requests", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxMarketingAgentRouter(unavailablePool as never));
    const response = await request(app).get("/marketing/agent/performance")
      .query({ tenantId });
    expect(response.status).toBe(401);
  });

  it("rejects unauthenticated plan requests", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxMarketingAgentRouter(unavailablePool as never));
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .send({ productId, channel: "instagram" });
    expect(response.status).toBe(401);
  });

  it("rejects unknown fields and unsupported channels before persistence", async () => {
    const app = await createApp(unavailablePool);
    const unknown = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .send({ productId, channel: "instagram", publishNow: true });
    const unsupported = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .send({ productId, channel: "scrape-social" });
    expect(unknown.status).toBe(400);
    expect(unsupported.status).toBe(400);
  });

  it("validates a product identifier before database access", async () => {
    const app = await createApp(unavailablePool);
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .send({ productId: "not-a-uuid", channel: "instagram" });
    expect(response.status).toBe(400);
  });

  it("generates a local-only marketing draft for an authorized tenant and persists its audit event", async () => {
    const { pool, statements } = createMarketingPool("manager");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .send({ productId, channel: "instagram" });

    expect(response.status).toBe(200);
    expect(response.body.draft.agent).toBe("RINOVYX Smart Marketing Agent");
    expect(response.body.draft.mode).toBe("local_rules_no_external_ai");
    expect(response.body.draft.caption).toContain("محصول آزمایشی");
    expect(response.body.draft.variants).toHaveLength(3);
    expect(response.body.draft.audienceHypotheses.join(" ")).toContain("دسته ثبت‌شده «پوشاک»");
    expect(new Set(response.body.draft.variants).size).toBe(3);
    expect(response.body.draft.variants.every((variant: unknown) =>
      typeof variant === "string" && variant.includes("محصول آزمایشی")
    )).toBe(true);
    expect(response.body.draft.callToAction).toBeTruthy();
    expect(response.body.draft.safetyNotes).toEqual(expect.arrayContaining([
      expect.stringContaining("متن پیشنهادی"),
      expect.stringContaining("هیچ درخواست یا هزینه‌ای")
    ]));
    expect(statements.some(sql => sql.includes("FROM tenants t JOIN products p"))).toBe(true);
    expect(statements.some(sql => sql.includes("p.category_code"))).toBe(true);
    expect(statements.some(sql => sql.includes("p.availability_status = 'active'"))).toBe(true);
    expect(statements.some(sql => sql.includes("p.stock_quantity IS NULL OR p.stock_quantity > 0"))).toBe(true);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("maps every supported database category code to a safe Persian label", async () => {
    const categories = [
      ["jewelry_accessories", "زیورآلات و اکسسوری"],
      ["apparel", "پوشاک"],
      ["bags_shoes", "کیف و کفش"],
      ["apparel_bags_shoes", "پوشاک، کیف و کفش"],
      ["decor_handicrafts_art", "دکوراسیون و صنایع دستی"],
      ["cosmetics_personal_care", "آرایشی و مراقبت شخصی"],
      ["home_kitchen", "خانه و آشپزخانه"],
      ["furniture_large_appliances", "مبلمان و لوازم خانگی بزرگ"],
      ["toys_children", "اسباب‌بازی و محصولات کودک"],
      ["books_stationery_cultural", "کتاب و نوشت‌افزار"],
      ["food_home_made", "مواد غذایی و خوراکی خانگی"],
      ["tools_equipment_parts", "ابزار و قطعات"],
      ["mobile_computer_electronics", "موبایل، کامپیوتر و لوازم الکترونیکی"]
    ] as const;
    for (const [categoryCode, label] of categories) {
      const { pool } = createMarketingPool("manager", tenantId, categoryCode);
      const app = await createApp(pool);
      const response = await request(app).post("/marketing/agent/draft")
        .query({ tenantId })
        .send({ productId, channel: "instagram" });
      expect(response.status).toBe(200);
      expect(response.body.draft.audienceHypotheses.join(" ")).toContain(`دسته ثبت‌شده «${label}»`);
      expect(response.body.draft.audienceHypotheses.join(" ")).not.toContain(categoryCode);
      expect(response.body.draft.categoryGuidance.categoryLabel).toBe(label);
    }
  });

  it("maps every persisted product category code to its approved Persian label", async () => {
    const categories = [
      ["jewelry_accessories", "زیورآلات و اکسسوری"],
      ["apparel", "پوشاک"],
      ["bags_shoes", "کیف و کفش"],
      ["apparel_bags_shoes", "پوشاک، کیف و کفش"],
      ["decor_handicrafts_art", "دکوراسیون و صنایع دستی"],
      ["cosmetics_personal_care", "آرایشی و مراقبت شخصی"],
      ["home_kitchen", "خانه و آشپزخانه"],
      ["furniture_large_appliances", "مبلمان و لوازم خانگی بزرگ"],
      ["toys_children", "اسباب‌بازی و محصولات کودک"],
      ["books_stationery_cultural", "کتاب و نوشت‌افزار"],
      ["food_home_made", "مواد غذایی و خوراکی خانگی"],
      ["tools_equipment_parts", "ابزار و قطعات"],
      ["mobile_computer_electronics", "موبایل، کامپیوتر و لوازم الکترونیکی"]
    ] as const;

    for (const [categoryCode, expectedLabel] of categories) {
      const { pool } = createMarketingPool("manager", tenantId, categoryCode);
      const app = await createApp(pool);
      const response = await request(app).post("/marketing/agent/draft")
        .query({ tenantId })
        .send({ productId, channel: "instagram" });

      expect(response.status).toBe(200);
      expect(response.body.draft.audienceHypotheses.join(" ")).toContain("دسته ثبت‌شده «" + expectedLabel + "»");
    }
  });

  it("does not guess or expose an unknown product category", async () => {
    for (const categoryCode of [null, "unknown_category", "constructor", "toString", "__proto__"]) {
      const { pool } = createMarketingPool("manager", tenantId, categoryCode);
      const app = await createApp(pool);
      const response = await request(app).post("/marketing/agent/draft")
        .query({ tenantId })
        .send({ productId, channel: "instagram" });
      expect(response.status).toBe(200);
      expect(response.body.draft.audienceHypotheses.join(" ")).not.toContain("unknown_category");
      expect(response.body.draft.audienceHypotheses.join(" ")).not.toContain("دسته ثبت‌شده");
      expect(response.body.draft.audienceHypotheses.join(" ")).toContain("محصول «محصول آزمایشی»");
    }
  });

  it("denies a viewer permission to generate plans and does not read product data", async () => {
    const { pool, statements } = createMarketingPool("viewer");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .send({ productId, channel: "instagram" });

    expect(response.status).toBe(404);
    expect(statements.some(sql => sql.includes("FROM tenants t JOIN products p"))).toBe(false);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("does not disclose data when an authenticated user selects a tenant without active membership", async () => {
    const foreignTenantId = "00000000-0000-4000-8000-000000000099";
    const { pool, statements } = createMarketingPool("manager", tenantId);
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId: foreignTenantId })
      .send({ productId, channel: "instagram" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(statements.some(sql => sql.includes("FROM tenants t JOIN products p"))).toBe(false);
    expect(statements.some(sql => sql === "ROLLBACK")).toBe(true);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("does not describe a recorded lead conversion as a completed purchase", async () => {
    const { pool } = createMarketingPool("manager", tenantId, "apparel", [0, 0]);
    const app = await createApp(pool);
    const response = await request(app).get("/marketing/agent/performance").query({ tenantId });

    expect(response.status).toBe(200);
    expect(response.body.analysis.metrics).toMatchObject({
      convertedLeads: 2,
      attributedOrders: 0
    });
    expect(response.body.analysis.findings[0]).toContain("تبدیل مشتریان بالقوه به مشتری ثبت شده");
    expect(response.body.analysis.findings[0]).toContain("سفارشی به این برنامه تبلیغاتی نسبت داده نشده");
    expect(response.body.analysis.findings[0]).not.toContain("مشتری خرید کرده");
    expect(response.body.recovery.suggestedAction).toContain("به مشتری تبدیل نشده‌اند");
  });

  it("does not describe unconverted leads as customers who have not purchased", async () => {
    const { pool } = createMarketingPool("manager", tenantId, "apparel", [0, 0], 0);
    const app = await createApp(pool);
    const response = await request(app).get("/marketing/agent/performance").query({ tenantId });

    expect(response.status).toBe(200);
    expect(response.body.analysis.metrics).toMatchObject({
      convertedLeads: 0,
      attributedOrders: 0
    });
    expect(response.body.analysis.findings[0]).toContain("تبدیل آن به مشتری ثبت نشده است");
    expect(response.body.analysis.findings[0]).not.toContain("خریدی ثبت نشده");
    expect(response.body.recovery.suggestedAction).toContain("به مشتری تبدیل نشده‌اند");
  });

  it("returns tenant-scoped campaign attribution metrics without claiming paid revenue", async () => {
    const { pool, statements } = createMarketingPool("manager");
    const app = await createApp(pool);
    const response = await request(app).get("/marketing/agent/performance").query({ tenantId });

    expect(response.status).toBe(200);
    expect(response.body.campaigns).toHaveLength(1);
    expect(response.body.campaigns[0]).toMatchObject({
      campaignId: "00000000-0000-4000-8000-000000000030",
      leads: 4,
      customers: 2,
      attributedOrders: 3,
      recordedOrderValueMinorUnits: null,
      currencyCode: null,
      recordedOrderValuesByCurrency: [
        {
          currencyCode: "IRR",
          currencyMinorUnitExponent: 0,
          attributedOrders: 1,
          recordedOrderValueMinorUnits: "1250000"
        },
        {
          currencyCode: "USD",
          currencyMinorUnitExponent: 2,
          attributedOrders: 2,
          recordedOrderValueMinorUnits: "2500"
        }
      ]
    });
    expect(response.body.analysis).toMatchObject({
      capability: "analysis",
      mode: "local_rules_no_external_ai",
      scope: "latest_100_campaigns",
      metrics: { leads: 4, customers: 2, convertedLeads: 2, attributedOrders: 3 }
    });
    expect(response.body.analysis.findings).toHaveLength(1);
    expect(response.body.analysis.findings[0]).toContain("برای این برنامه تبلیغاتی، هم تبدیل ثبت‌شده و هم سفارش منتسب وجود دارد");
    expect(response.body.analysis.findings[0]).not.toContain("مسیر جذب مشتری تا ثبت سفارش");
    expect(response.body.recovery).toMatchObject({
      capability: "recovery",
      mode: "local_rules_no_external_ai",
      unconvertedLeadCount: 2,
      taskCreated: false,
      messageSent: false
    });
    expect(response.body.recovery.suggestionEndpoint).toBe("/marketing/agent/recovery/suggest");
    expect(response.body.limitations.join(" ")).toContain("پرداخت قطعی");
    expect(statements.some(sql => sql.includes("WITH campaign_scope AS"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });
});
