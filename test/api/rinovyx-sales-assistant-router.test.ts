import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxSalesAssistantRouter } from "../../src/api/rinovyx-sales-assistant-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const productId = "00000000-0000-4000-8000-000000000001";
const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";

const unavailablePool = {
  connect: async () => { throw new Error("Database intentionally unavailable."); },
  query: async () => { throw new Error("Database intentionally unavailable."); }
};

function createPool(role: "owner" | "manager" | "editor" | "viewer" = "manager", allowedTenantId = tenantId) {
  const statements: string[] = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      statements.push(sql);
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        const matches = values?.[0] === allowedTenantId;
        return {
          rows: matches ? [{
            membership_id: "00000000-0000-4000-8000-000000000020",
            role, generation: 1, version: "1"
          }] : [],
          rowCount: matches ? 1 : 0
        };
      }
      if (sql.includes("JOIN products p ON p.tenant_id = t.id")) {
        return {
          rows: [{
            store_name: "فروشگاه آزمایشی",
            product_name: "محصول آزمایشی",
            product_description: "توضیحات معتبر محصول برای راهنمایی خریدار.",
            price_minor_units: "1250000",
            currency_code: "IRR",
            currency_minor_unit_exponent: 0
          }],
          rowCount: 1
        };
      }
      if (sql.includes("INSERT INTO security_audit_events")) {
        return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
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
    subject: "rinovyx-sales-assistant-test",
    userId
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxSalesAssistantRouter(pool as never));
  return app;
}

describe("RINOVYX sales assistant API boundary", () => {
  it("rejects unauthenticated requests", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxSalesAssistantRouter(unavailablePool as never));
    const response = await request(app).post("/marketing/agent/reply-suggestion")
      .query({ tenantId }).send({ productId });
    expect(response.status).toBe(401);
  });

  it("rejects invalid identifiers and unknown fields before database access", async () => {
    const app = await createApp(unavailablePool);
    const invalidId = await request(app).post("/marketing/agent/reply-suggestion")
      .query({ tenantId }).send({ productId: "bad" });
    const unknown = await request(app).post("/marketing/agent/reply-suggestion")
      .query({ tenantId }).send({ productId, sendNow: true });
    expect(invalidId.status).toBe(400);
    expect(unknown.status).toBe(400);
  });

  it("generates an audited tenant-scoped draft without sending a message", async () => {
    const { pool, statements } = createPool();
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/reply-suggestion")
      .query({ tenantId })
      .send({ productId, customerMessage: "سلام، قیمت این محصول چقدر است؟", tone: "friendly" });

    expect(response.status).toBe(200);
    expect(response.body.suggestion.agent).toBe("RINOVYX Smart Marketing Agent");
    expect(response.body.suggestion.capability).toBe("sales_reply_draft");
    expect(response.body.suggestion.draftReply).toContain("1250000 IRR");
    expect(response.body.suggestion.sellerReviewRequired).toBe(true);
    expect(response.body.suggestion.externalMessageSent).toBe(false);
    expect(statements.some(sql => sql.includes("JOIN products p ON p.tenant_id = t.id"))).toBe(true);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("does not treat marketing permission as the sales suggestion permission", async () => {
    const { pool, statements } = createPool("viewer");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/reply-suggestion")
      .query({ tenantId }).send({ productId });

    expect(response.status).toBe(404);
    expect(statements.some(sql => sql.includes("JOIN products p ON p.tenant_id = t.id"))).toBe(false);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("does not grant sales suggestions to an editor with marketing management", async () => {
    const { pool, statements } = createPool("editor");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/reply-suggestion")
      .query({ tenantId }).send({ productId });

    expect(response.status).toBe(404);
    expect(statements.some(sql => sql.includes("JOIN products p ON p.tenant_id = t.id"))).toBe(false);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("denies a viewer and does not read product data", async () => {
    const { pool, statements } = createPool("viewer");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/reply-suggestion")
      .query({ tenantId }).send({ productId });

    expect(response.status).toBe(404);
    expect(statements.some(sql => sql.includes("JOIN products p ON p.tenant_id = t.id"))).toBe(false);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });

  it("does not disclose data for a tenant without active membership", async () => {
    const foreignTenantId = "00000000-0000-4000-8000-000000000099";
    const { pool, statements } = createPool("manager");
    const app = await createApp(pool);
    const response = await request(app).post("/marketing/agent/reply-suggestion")
      .query({ tenantId: foreignTenantId }).send({ productId });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(statements.some(sql => sql.includes("JOIN products p ON p.tenant_id = t.id"))).toBe(false);
    expect(statements.some(sql => sql === "ROLLBACK")).toBe(true);
  });
});
