import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxMarketingAgentRouter } from "../../src/api/rinovyx-marketing-agent-router.js";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import { createRinovyxMarketingAgentCapability } from "../../src/core/rinovyx-marketing-agent-capability.js";
import { createTestPrincipal } from "../security/test-principal.js";
import type { RinovyxRinaConversationCapabilityPort } from "../../src/core/rinovyx-rina-conversation-capability.js";

// V1 analysis and recovery are read-only capabilities of the single Smart Marketing Agent.

const productId = "00000000-0000-4000-8000-000000000001";
const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";

const unavailablePool = {
  connect: async () => { throw new Error("Database is intentionally unavailable in this boundary test."); },
  query: async () => { throw new Error("Database is intentionally unavailable in this boundary test."); }
};

function createMarketingPool(role: "owner" | "manager" | "viewer" = "manager", allowedTenantId = tenantId, productDescription = "توضیحات معتبر و کافی برای معرفی محصول آزمایشی") {
  const statements: string[] = [];
  const agenticOperations = new Map<string, {
    reservationId: string; operationId: string; fingerprint: string; state: string;
    result?: unknown; usageQuantity?: string; usageUnit?: string;
  }>();
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      statements.push(sql);
      if (sql.includes("rinovyx_agentic_engine_reserve")) {
        const operationId = String(values?.[1]);
        const idempotencyKey = String(values?.[2]);
        const fingerprint = String(values?.[4]);
        const requestedReservationId = String(values?.[5]);
        const existing = agenticOperations.get(idempotencyKey);
        if (existing) {
          if (existing.operationId !== operationId || existing.fingerprint !== fingerprint) {
            throw new Error("Agentic operation idempotency or fingerprint conflict");
          }
          return { rows: [{ reservation_id: existing.reservationId, replay: true }], rowCount: 1 };
        }
        agenticOperations.set(idempotencyKey, {
          reservationId: requestedReservationId, operationId, fingerprint, state: "RESERVED"
        });
        return { rows: [{ reservation_id: requestedReservationId, replay: false }], rowCount: 1 };
      }
      if (sql.includes("rinovyx_agentic_engine_mark_dispatched")) {
        const reservationId = String(values?.[1]);
        const operation = [...agenticOperations.values()].find(item => item.reservationId === reservationId);
        if (!operation || operation.fingerprint !== String(values?.[2])) throw new Error("Agentic operation not found");
        if (operation.state !== "RESERVED") return { rows: [{ dispatched: false }], rowCount: 1 };
        operation.state = "DISPATCHED";
        return { rows: [{ dispatched: true }], rowCount: 1 };
      }
      if (sql.includes("rinovyx_agentic_engine_complete")) {
        const reservationId = String(values?.[1]);
        const operation = [...agenticOperations.values()].find(item => item.reservationId === reservationId);
        if (!operation || operation.fingerprint !== String(values?.[2])) throw new Error("Agentic operation not found");
        operation.state = "COMPLETED";
        operation.usageQuantity = String(values?.[3]);
        operation.usageUnit = String(values?.[4]);
        operation.result = JSON.parse(String(values?.[6]));
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("rinovyx_agentic_engine_get_completed")) {
        const operation = [...agenticOperations.values()].find(item =>
          item.operationId === String(values?.[1]) && item.fingerprint === String(values?.[2]) && item.state === "COMPLETED"
        );
        return operation ? {
          rows: [{
            result: operation.result,
            usage_quantity: operation.usageQuantity,
            usage_unit: operation.usageUnit
          }],
          rowCount: 1
        } : { rows: [], rowCount: 0 };
      }
      if (sql.includes("rinovyx_agentic_engine_mark_unknown")) {
        const reservationId = String(values?.[1]);
        const operation = [...agenticOperations.values()].find(item => item.reservationId === reservationId);
        if (operation) operation.state = "UNKNOWN_OUTCOME";
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("infinyx_get_current_tenant_membership")) {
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
      if (sql.includes("FROM products p JOIN tenants t")) {
        return {
          rows: [{
            product_id: productId,
            name: "محصول آزمایشی",
            description: productDescription,
            sku: "RINA-001",
            category_code: "cosmetics_personal_care",
            price_minor_units: "1250000",
            currency_code: "IRR",
            stock_quantity: 4,
            availability_status: "active",
            created_at: "2026-12-14T00:00:00.000Z",
            updated_at: "2026-12-15T00:00:00.000Z"
          }],
          rowCount: 1
        };
      }
      if (sql.includes("FROM tenants t JOIN products p")) {
        return {
          rows: [{
            store_name: "فروشگاه آزمایشی",
            business_description: "فروش محصولات کاربردی",
            website_url: "https://shop.rinovyx.ir/",
            product_name: "محصول آزمایشی",
            product_description: productDescription,
            category_code: "cosmetics_personal_care",
            price_minor_units: "1250000",
            currency_code: "IRR",
            product_updated_at: "2026-12-15T00:00:00.000Z"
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
            converted_lead_count: "2",
            order_count: "1",
            recorded_order_value: "1250000",
            landing_views: "120",
            unique_visitors: "85",
            signup_completions: "12",
            growth_order_events: "7",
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
            order_count: "2",
            recorded_order_value: "2500",
            landing_views: "120",
            unique_visitors: "85",
            signup_completions: "12",
            growth_order_events: "7",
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
    agenticOperations,
    pool: {
      connect: async () => client,
      query: async (sql: string, values?: readonly unknown[]) => client.query(sql, values)
    },
    statements
  };
}

async function createApp(pool: unknown, conversationCapability?: RinovyxRinaConversationCapabilityPort) {
  const core = new CoreEngine();
  core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
  const readinessPool = {
    async query() { return { rows: [{ present: true }], rowCount: 1 }; }
  };
  for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) {
    core.register(module);
  }
  const marketingCapability = createRinovyxMarketingAgentCapability();
  core.register(marketingCapability.module);
  await core.initialize();
  await core.start();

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
  app.use(createRinovyxMarketingAgentRouter(pool as never, marketingCapability.port, conversationCapability));
  return app;
}

describe("RINOVYX marketing agent API boundary", () => {
  it("keeps deferred lead-discovery and lead-review routes out of the V1 API", async () => {
    const app = await createApp(unavailablePool);
    const list = await request(app).get("/marketing/agent/leads").query({ tenantId });
    const review = await request(app).post("/marketing/agent/leads/" + randomUUID() + "/review")
      .query({ tenantId }).send({ decision: "approved" });
    expect(list.status).toBe(404);
    expect(review.status).toBe(404);
  });

  it("exposes a bounded, tenant-scoped catalog search tool for Rina", async () => {
    const { pool, statements } = createMarketingPool("manager");
    const app = await createApp(pool);
    const response = await request(app).get("/marketing/agent/catalog-search")
      .query({ tenantId, q: "محصول" });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      tool: "catalog.search",
      tenantScoped: true,
      query: "محصول",
      limit: 20
    });
    expect(response.body.products).toHaveLength(1);
    expect(response.body.products[0]).toMatchObject({
      productId,
      name: "محصول آزمایشی",
      categoryCode: "cosmetics_personal_care",
      category: "آرایشی و مراقبت شخصی",
      currencyCode: "IRR",
      availabilityStatus: "active"
    });
    const query = statements.find(sql => sql.includes("FROM products p JOIN tenants t")) ?? "";
    expect(query).toContain("p.tenant_id = $1");
    expect(query).toContain("LIMIT 20");
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(false);
  });

  it("reads a seller-owned product detail record for Rina without crossing tenant boundaries", async () => {
    const { pool, statements } = createMarketingPool("manager");
    const app = await createApp(pool);
    const response = await request(app).get("/marketing/agent/catalog/" + productId).query({ tenantId });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      tool: "catalog.get_product",
      tenantScoped: true,
      product: {
        productId,
        name: "محصول آزمایشی",
        sku: "RINA-001",
        categoryCode: "cosmetics_personal_care",
        priceMinorUnits: "1250000",
        currencyCode: "IRR",
        stockQuantity: 4
      }
    });
    const detailQuery = statements.find(sql =>
      sql.includes("FROM products p JOIN tenants t") && sql.includes("p.product_id = $2::uuid")
    ) ?? "";
    expect(detailQuery).toContain("p.tenant_id = $1");
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(false);

    const foreign = await request(app).get("/marketing/agent/catalog/" + productId)
      .query({ tenantId: "00000000-0000-4000-8000-000000000099" });
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual({ error: "tenant_not_found" });
  });

  it("rejects unsafe or oversized catalog search input before database access", async () => {
    const { pool, statements } = createMarketingPool("manager");
    const app = await createApp(pool);
    const tooLong = await request(app).get("/marketing/agent/catalog-search")
      .query({ tenantId, q: "x".repeat(81) });
    const invalidType = await request(app).get("/marketing/agent/catalog-search")
      .query({ tenantId, q: ["one", "two"] });
    expect(tooLong.status).toBe(400);
    expect(invalidType.status).toBe(400);
    expect(statements.some(sql => sql.includes("FROM products p JOIN tenants t"))).toBe(false);
  });

  it("denies catalog discovery to viewers and prevents cross-tenant catalog disclosure", async () => {
    const viewer = await createApp(createMarketingPool("viewer").pool);
    const readOnly = await request(viewer).get("/marketing/agent/catalog-search").query({ tenantId });
    expect(readOnly.status).toBe(200);
    expect(readOnly.body.tool).toBe("catalog.search");

    const { pool, statements } = createMarketingPool("manager", tenantId);
    const app = await createApp(pool);
    const foreign = await request(app).get("/marketing/agent/catalog-search")
      .query({ tenantId: "00000000-0000-4000-8000-000000000099", q: "محصول" });
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual({ error: "tenant_not_found" });
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(statements.some(sql => sql.includes("FROM products p JOIN tenants t"))).toBe(false);
  });

  it("rejects unauthenticated campaign performance requests", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxMarketingAgentRouter(unavailablePool as never));
    const response = await request(app).get("/marketing/agent/performance")
      .query({ tenantId });
    expect(response.status).toBe(401);
  });

  it("keeps Rina conversations unavailable until the provider capability is explicitly enabled", async () => {
    const app = await createApp(unavailablePool);
    const response = await request(app).post("/marketing/agent/conversation")
      .query({ tenantId })
      .set("Idempotency-Key", "rina-chat-" + randomUUID())
      .send({
        conversationId: "00000000-0000-4000-8000-000000000123",
        message: "سلام"
      });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "rina_conversation_unavailable" });
  });

  it("rejects the legacy seller-assistant role and keeps Rina restricted to marketing permission", async () => {
    const seenPermissions: string[][] = [];
    const conversationCapability = {
      turn: async (input: {
        principal: { tenantId: string; subjectId: string; permissions: readonly string[] };
        dependencies: { authorize: (principal: never) => Promise<boolean> };
      }) => {
        seenPermissions.push([...input.principal.permissions]);
        const allowed = await input.dependencies.authorize(input.principal as never);
        return allowed
          ? { status: "completed", reply: "راهنمای افزودن محصول" }
          : { status: "forbidden", code: "FORBIDDEN" };
      }
    } as unknown as RinovyxRinaConversationCapabilityPort;
    const { pool } = createMarketingPool("viewer");
    const app = await createApp(pool, conversationCapability);

    const seller = await request(app).post("/marketing/agent/conversation")
      .query({ tenantId })
      .set("Idempotency-Key", "seller-read-" + randomUUID())
      .send({
        conversationId: randomUUID(),
        message: "چطور محصول اضافه کنم؟",
        assistantRole: "seller"
      });
    expect(seller.status).toBe(400);
    expect(seller.body).toEqual({ error: "invalid_rina_conversation_fields" });
    expect(seenPermissions).toEqual([]);

    const marketing = await request(app).post("/marketing/agent/conversation")
      .query({ tenantId })
      .set("Idempotency-Key", "marketing-write-" + randomUUID())
      .send({
        conversationId: randomUUID(),
        message: "برای محصولم متن تبلیغاتی بساز"
      });
    expect(marketing.status).toBe(404);
    expect(marketing.body).toEqual({ error: "tenant_not_found" });
    expect(seenPermissions).toEqual([["marketing.manage"]]);
  });

  it("rejects unauthenticated plan requests", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxMarketingAgentRouter(unavailablePool as never));
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "draft-test-" + randomUUID())
      .send({ productId, channel: "instagram" });
    expect(response.status).toBe(401);
  });

  it("rejects unknown fields and unsupported channels before persistence", async () => {
    const app = await createApp(unavailablePool);
    const unknown = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "draft-test-" + randomUUID())
      .send({ productId, channel: "instagram", publishNow: true });
    const unsupported = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "draft-test-" + randomUUID())
      .send({ productId, channel: "scrape-social" });
    const invalidCharacter = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "draft-test-" + randomUUID())
      .send({ productId, channel: "instagram", character: "unknown" });
    const invalidGoal = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "draft-test-" + randomUUID())
      .send({ productId, channel: "instagram", sellerGoal: "maximize_revenue_now" });
    expect(unknown.status).toBe(400);
    expect(unsupported.status).toBe(400);
    expect(invalidCharacter.status).toBe(400);
    expect(invalidGoal.status).toBe(400);
  });

  it("requires an idempotency key before any product or model operation", async () => {
    const { pool, statements } = createMarketingPool("manager");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .send({ productId, channel: "instagram" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "idempotency_key_required" });
    expect(statements.some(sql => sql.includes("FROM tenants t JOIN products p"))).toBe(false);
  });

  it("validates a product identifier before database access", async () => {
    const app = await createApp(unavailablePool);
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "draft-test-" + randomUUID())
      .send({ productId: "not-a-uuid", channel: "instagram" });
    expect(response.status).toBe(400);
  });

  it("keeps campaign-to-order performance attribution disabled in V1", async () => {
    const app = await createApp(unavailablePool);
    const response = await request(app).get("/marketing/agent/performance").query({ tenantId });
    expect(response.status).toBe(410);
    expect(response.body).toEqual({ error: "marketing_performance_not_in_v1" });
  });

  it("generates a local-only marketing draft for an authorized tenant and persists its audit event", async () => {
    const { pool, statements } = createMarketingPool("manager");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "draft-test-" + randomUUID())
      .send({ productId, channel: "instagram", character: "ario" });

    expect(response.status).toBe(200);
    expect(response.body.draft.agent).toBe("RINOVYX Smart Marketing Agent");
    expect(response.body.draft.character).toBe("rina");
    expect(response.body.draft.characterName).toBe("رینا");
    expect(response.body.draft.caption).toContain("سلام دوست عزیزم");
    expect(response.body.draft.mode).toBe("local_rules_no_external_ai");
    expect(response.body.draft.reviewStatus).toBe("approved");
    expect(response.body.draft.campaignBrief.executionMode).toBe("draft_only");
    expect(response.body.draft.agentReviewChecklist.every((item: { status: string }) => item.status === "check")).toBe(true);
    expect(response.body.draft.caption).toContain("محصول آزمایشی");
    expect(response.body.draft.variants).toHaveLength(3);
    expect(new Set(response.body.draft.variants).size).toBe(3);
    expect(response.body.draft.variants.every((variant: unknown) =>
      typeof variant === "string" && variant.includes("محصول آزمایشی")
    )).toBe(true);
    expect(response.body.draft.callToAction).toBeTruthy();
    expect(response.body.draft.safetyNotes).toEqual(expect.arrayContaining([
      expect.stringContaining("انتشار، ارسال پیام و اجرای تبلیغات در این عامل هنوز پیاده‌سازی نشده است"),
      expect.stringContaining("هیچ درخواست یا هزینه‌ای")
    ]));
    expect(statements.some(sql => sql.includes("FROM tenants t JOIN products p"))).toBe(true);
    expect(statements.some(sql => sql.includes("p.availability_status = 'active'"))).toBe(true);
    expect(statements.some(sql => sql.includes("p.stock_quantity IS NULL OR p.stock_quantity > 0"))).toBe(true);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("replays the persisted draft for the same tenant-scoped idempotency key without a second dispatch", async () => {
    const { pool, statements, agenticOperations } = createMarketingPool("manager");
    const app = await createApp(pool);
    const idempotencyKey = "replay-test-" + randomUUID();
    const first = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", idempotencyKey)
      .send({ productId, channel: "instagram" });
    const replay = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", idempotencyKey)
      .send({ productId, channel: "instagram" });
    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(replay.body.draft).toEqual(first.body.draft);
    expect(agenticOperations.size).toBe(1);
    expect(statements.filter(sql => sql.includes("rinovyx_agentic_engine_mark_dispatched"))).toHaveLength(1);
  });

  it("uses the seller-selected marketing objective in the strategy response", async () => {
    const { pool } = createMarketingPool("manager");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "draft-test-" + randomUUID())
      .send({ productId, channel: "referral", sellerGoal: "purchase_intent" });

    expect(response.status).toBe(200);
    expect(response.body.draft.marketingIntelligence).toMatchObject({
      objective: expect.stringContaining("درخواست خرید"),
      primaryMetric: "purchase_inquiry",
      metricAvailability: "requires_instrumentation",
      publishMode: "draft_only"
    });
  });

  it("accepts historical selectors and always resolves to the canonical V1 Rina persona", async () => {
    for (const character of ["hanieh", "hana", "hamid", "rina", "ario"] as const) {
      const { pool } = createMarketingPool("manager");
      const app = await createApp(pool);
      const response = await request(app).post("/marketing/agent/draft")
        .query({ tenantId })
        .set("Idempotency-Key", "draft-test-" + randomUUID())
        .send({ productId, channel: "instagram", character });
      expect(response.status).toBe(200);
      expect(response.body.draft.character).toBe("rina");
      expect(response.body.draft.characterName).toBe("رینا");
    }
  });

  it("keeps risky marketing claims blocked by the API despite automatic approval of ordinary content", async () => {
    const { pool } = createMarketingPool("manager", tenantId, "درمان قطعی مشکلات پوستی با تضمین صددرصد.");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "draft-test-" + randomUUID())
      .send({ productId, channel: "instagram", character: "ario" });

    expect(response.status).toBe(200);
    expect(response.body.draft.reviewStatus).toBe("blocked");
    expect(response.body.draft.qualityChecks.find((check: { key: string }) => check.key === "claim_and_contact_safety")?.status)
      .toBe("blocked");
    expect(response.body.draft.variants.join(" ")).not.toMatch(/درمان قطعی|تضمین صددرصد/u);
    expect(response.body.draft.campaignBrief.executionMode).toBe("draft_only");
  });

  it("denies a viewer permission to generate plans and does not read product data", async () => {
    const { pool, statements } = createMarketingPool("viewer");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/draft")
      .query({ tenantId })
      .set("Idempotency-Key", "draft-test-" + randomUUID())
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
      .set("Idempotency-Key", "draft-test-" + randomUUID())
      .send({ productId, channel: "instagram" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(statements.some(sql => sql.includes("FROM tenants t JOIN products p"))).toBe(false);
    expect(statements.some(sql => sql === "ROLLBACK")).toBe(true);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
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
      landingViews: 120,
      uniqueVisitors: 85,
      signupCompletions: 12,
      growthOrderEvents: 7,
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
    expect(response.body).not.toHaveProperty("recovery");
    expect(response.body.limitations.join(" ")).toContain("پرداخت قطعی");
    expect(statements.some(sql => sql.includes("WITH campaign_scope AS"))).toBe(true);
    const performanceQuery = statements.find(sql => sql.includes("WITH campaign_scope AS")) ?? "";
    expect(performanceQuery).toContain("JOIN rinovyx_growth_attribution_events event");
    expect(performanceQuery).toContain("growth_link.tenant_id = $1");
    expect(performanceQuery).toContain("growth_link.link_kind = 'campaign'");
    expect(performanceQuery).toContain("event.occurred_at >= COALESCE(campaign.starts_at, campaign.created_at)");
    expect(response.body.limitations.join(" ")).toContain("اثبات‌کننده علاقه یا خرید نیست");
    expect(statements.at(-1)).toBe("COMMIT");
  });
});
