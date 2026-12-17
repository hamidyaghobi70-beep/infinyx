import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxMarketingRecoveryCapability } from "../../src/core/rinovyx-marketing-recovery-capability.js";
import type { RinovyxMarketingRecoveryCapabilityPort } from "../../src/core/rinovyx-marketing-recovery-capability.js";
import { createRinovyxFollowUpRouter } from "../../src/api/rinovyx-follow-up-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function activeRecoveryCapability(): Promise<RinovyxMarketingRecoveryCapabilityPort> {
  const core = new CoreEngine();
  core.register({ id: "rinovyx-marketing-growth", version: "1.0.0" });
  const capability = createRinovyxMarketingRecoveryCapability();
  core.register(capability.module);
  await core.initialize();
  await core.start();
  return capability.port;
}


async function followUpApiApp(pool: unknown, capability = {
  readFollowUps: async () => [{
    follow_up_id: "00000000-0000-4000-8000-000000000031",
    customer_id: customerId, title: "Call back", due_at: new Date("2026-12-18T10:00:00.000Z"),
    notes: null, status: "open" as const, completed_at: null,
    created_at: new Date("2026-12-17T10:00:00.000Z"), updated_at: new Date("2026-12-17T10:00:00.000Z")
  }],
  createFollowUp: async () => "created" as const,
  updateFollowUp: async () => "updated" as const
}) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
    subject: "rinovyx-follow-up-write-test", userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
  app.use(express.json());
  app.use(createRinovyxFollowUpRouter(pool as never, undefined, capability as never));
  return app;
}

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-follow-up-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxFollowUpRouter(unusedPool as never, await activeRecoveryCapability()));
  return app;
}

const tenantId = "00000000-0000-4000-8000-000000000010";
const customerId = "00000000-0000-4000-8000-000000000021";

function createSuggestionPool(allowedTenantId = tenantId, role: "manager" | "editor" = "manager") {
  const statements: string[] = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      statements.push(sql);
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        const allowed = values?.[0] === allowedTenantId;
        return { rows: allowed ? [{
          membership_id: "00000000-0000-4000-8000-000000000020",
          role, generation: 1, version: "1"
        }] : [], rowCount: allowed ? 1 : 0 };
      }
      if (sql.includes("FROM customers c")) {
        return { rows: [{
          name: "مشتری آزمایشی", record_type: "lead", source: "instagram",
          created_at: new Date("2026-12-09T08:00:00.000Z"),
          open_follow_up_count: 0, last_completed_follow_up_at: null, has_order: false
        }], rowCount: 1 };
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

describe("RINOVYX internal Follow-up API boundary", () => {
  it("rejects unauthenticated reads and writes", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxFollowUpRouter(unusedPool as never));
    const listed = await request(app).get("/store/follow-ups").query({ tenantId: "tenant-a" });
    const created = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", title: "Call back", dueAt: "2026-12-06T10:00:00Z" });
    expect(listed.status).toBe(401);
    expect(created.status).toBe(401);
  });

  it("fails closed before database access when the Core recovery port is absent", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-follow-up-no-core", userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxFollowUpRouter(unusedPool as never));
    const response = await request(app).post("/marketing/agent/recovery/suggest")
      .query({ tenantId }).send({ customerId });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "recovery_capability_unavailable" });
  });

  it("rejects unauthenticated acquisition-agent suggestions", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxFollowUpRouter(unusedPool as never));
    const response = await request(app).post("/marketing/agent/recovery/suggest")
      .query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002" });
    expect(response.status).toBe(401);
  });

  it("validates acquisition-agent input before database access", async () => {
    const app = await authenticatedApp();
    const invalidId = await request(app).post("/marketing/agent/recovery/suggest")
      .query({ tenantId: "tenant-a" }).send({ customerId: "bad-id" });
    const unexpected = await request(app).post("/marketing/agent/recovery/suggest")
      .query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", sendMessage: true });
    expect(invalidId.status).toBe(400);
    expect(invalidId.body).toEqual({ error: "invalid_acquisition_agent_request" });
    expect(unexpected.status).toBe(400);
  });

  it("returns an audited tenant-scoped suggestion without creating tasks or sending messages", async () => {
    const { pool, statements } = createSuggestionPool();
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-follow-up-success", userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    const followUpPort = {
      readFollowUps: async () => [],
      createFollowUp: async () => "created" as const,
      updateFollowUp: async () => "updated" as const,
      readRecoveryContext: async () => ({
        customerName: "مشتری آزمایشی", recordType: "lead" as const, source: "instagram" as const,
        createdAt: new Date("2026-12-09T08:00:00.000Z"), openFollowUpCount: 0,
        lastCompletedFollowUpAt: null, hasOrder: false
      })
    };
    app.use(createRinovyxFollowUpRouter(pool as never, await activeRecoveryCapability(), followUpPort as never));
    const response = await request(app).post("/marketing/agent/recovery/suggest")
      .query({ tenantId }).send({ customerId });

    expect(response.status).toBe(200);
    expect(response.body.suggestion).toMatchObject({
      agent: "RINOVYX Smart Marketing Agent", capability: "recovery",
      sellerApprovalRequired: true, taskCreated: false, messageSent: false
    });
    expect(statements.some(sql => sql.includes("FROM customers c"))).toBe(false);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(statements.some(sql => /FROM customers c|FROM customer_follow_ups|INSERT INTO customer_follow_ups|UPDATE customer_follow_ups|INSERT INTO orders/i.test(sql))).toBe(false);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("does not read customer data for a tenant without active membership", async () => {
    const { pool, statements } = createSuggestionPool();
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-follow-up-foreign-tenant", userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxFollowUpRouter(pool as never, await activeRecoveryCapability()));
    const response = await request(app).post("/marketing/agent/recovery/suggest")
      .query({ tenantId: "00000000-0000-4000-8000-000000000099" }).send({ customerId });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(statements.some(sql => sql.includes("FROM customers c"))).toBe(false);
    expect(statements.some(sql => sql === "ROLLBACK")).toBe(true);
  });

  it("lists, creates and updates follow-ups through Core with tenant permission and audit", async () => {
    const { pool, statements } = createSuggestionPool(tenantId, "editor");
    const app = await followUpApiApp(pool);
    const listed = await request(app).get("/store/follow-ups").query({ tenantId, status: "open", customerId });
    expect(listed.status).toBe(200);
    expect(listed.body.followUps[0]).toMatchObject({
      followUpId: "00000000-0000-4000-8000-000000000031", customerId, title: "Call back", status: "open"
    });
    const created = await request(app).post("/store/follow-ups").query({ tenantId })
      .send({ customerId, title: "Call back", dueAt: "2026-12-18T10:00:00Z" });
    expect(created.status).toBe(201);
    expect(created.body.followUpId).toMatch(/^[0-9a-f-]{36}$/iu);
    const updated = await request(app).patch("/store/follow-ups/00000000-0000-4000-8000-000000000031")
      .query({ tenantId }).send({ status: "completed" });
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual({ status: "updated" });
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(statements.some(sql => /FROM customer_follow_ups|INSERT INTO customer_follow_ups|UPDATE customer_follow_ups/i.test(sql))).toBe(false);
  });

  it("fails closed after tenant authorization when the Core follow-up capability is absent", async () => {
    const { pool, statements } = createSuggestionPool(tenantId, "editor");
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-follow-up-no-core-port", userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(express.json());
    app.use(createRinovyxFollowUpRouter(pool as never, await activeRecoveryCapability()));
    const response = await request(app).get("/store/follow-ups").query({ tenantId });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "tenant_service_unavailable" });
    expect(statements.some(sql => sql.includes("infinyx_get_current_tenant_membership"))).toBe(true);
    expect(statements.some(sql => sql.includes("FROM customer_follow_ups"))).toBe(false);
  });

  it("validates tenant, filters, identifiers, dates, status and unexpected fields before DB access", async () => {
    const app = await authenticatedApp();
    const tenant = await request(app).get("/store/follow-ups").query({ tenantId: " " });
    const filter = await request(app).get("/store/follow-ups").query({ tenantId: "tenant-a", status: "pending" });
    const customer = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "bad-id", title: "Call back", dueAt: "2026-12-06T10:00:00Z" });
    const date = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", title: "Call back", dueAt: "tomorrow" });
    const invalidCalendarDate = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", title: "Call back", dueAt: "2026-02-31T10:00:00Z" });
    const invalidLeapDay = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", title: "Call back", dueAt: "2025-02-29T10:00:00Z" });
    const validLeapDay = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", title: "Call back", dueAt: "2028-02-29T10:00:00Z" });
    const extra = await request(app).post("/store/follow-ups").query({ tenantId: "tenant-a" })
      .send({ customerId: "00000000-0000-4000-8000-000000000002", title: "Call back", dueAt: "2026-12-06T10:00:00Z", sendEmail: true });
    const patch = await request(app).patch("/store/follow-ups/bad-id").query({ tenantId: "tenant-a" }).send({ status: "sent" });
    expect(tenant.status).toBe(400);
    expect(filter.status).toBe(400);
    expect(customer.status).toBe(400);
    expect(date.status).toBe(400);
    expect(invalidCalendarDate.status).toBe(400);
    expect(invalidLeapDay.status).toBe(400);
    expect(validLeapDay.status).toBe(503);
    expect(extra.status).toBe(400);
    expect(patch.status).toBe(400);
  });
});
