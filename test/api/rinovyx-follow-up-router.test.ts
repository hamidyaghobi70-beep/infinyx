import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxFollowUpRouter } from "../../src/api/rinovyx-follow-up-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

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
  app.use(createRinovyxFollowUpRouter(unusedPool as never));
  return app;
}

const tenantId = "00000000-0000-4000-8000-000000000010";
const customerId = "00000000-0000-4000-8000-000000000021";

function createSuggestionPool(allowedTenantId = tenantId) {
  const statements: string[] = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      statements.push(sql);
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        const allowed = values?.[0] === allowedTenantId;
        return { rows: allowed ? [{
          membership_id: "00000000-0000-4000-8000-000000000020",
          role: "manager", generation: 1, version: "1"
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



function createFollowUpCrudPool(role = "manager") {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const followUpId = "00000000-0000-4000-8000-000000000031";
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000020",
          role, generation: 1, version: "1"
        }], rowCount: 1 };
      }
      if (sql.includes("SELECT follow_up_id::text AS follow_up_id") &&
          sql.includes("FROM customer_follow_ups")) {
        return { rows: [{
          follow_up_id: followUpId, customer_id: "00000000-0000-4000-8000-000000000021",
          title: "Call back", due_at: new Date("2026-12-20T10:00:00.000Z"),
          notes: null, status: "open", completed_at: null,
          created_at: new Date("2026-12-15T10:00:00.000Z"),
          updated_at: new Date("2026-12-15T10:00:00.000Z")
        }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO customer_follow_ups")) {
        return { rows: [{ follow_up_id: followUpId }], rowCount: 1 };
      }
      if (sql.includes("UPDATE customer_follow_ups")) {
        return { rows: [{ follow_up_id: followUpId }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO security_audit_events")) {
        return { rows: [{ event_id: "00000000-0000-4000-8000-000000000040" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  return {
    pool: { connect: async () => client, query: async (sql: string, values: unknown[] = []) => client.query(sql, values) },
    calls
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
    app.use(createRinovyxFollowUpRouter(pool as never));
    const response = await request(app).post("/marketing/agent/recovery/suggest")
      .query({ tenantId }).send({ customerId });

    expect(response.status).toBe(200);
    expect(response.body.suggestion).toMatchObject({
      agent: "RINOVYX Smart Marketing Agent", capability: "recovery",
      sellerApprovalRequired: true, taskCreated: false, messageSent: false
    });
    expect(statements.some(sql => sql.includes("FROM customers c"))).toBe(true);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
    expect(statements.some(sql => /INSERT INTO customer_follow_ups|UPDATE customer_follow_ups|INSERT INTO orders/i.test(sql))).toBe(false);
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
    app.use(createRinovyxFollowUpRouter(pool as never));
    const response = await request(app).post("/marketing/agent/recovery/suggest")
      .query({ tenantId: "00000000-0000-4000-8000-000000000099" }).send({ customerId });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(statements.some(sql => sql.includes("FROM customers c"))).toBe(false);
    expect(statements.some(sql => sql === "ROLLBACK")).toBe(true);
  });


  it("lists, creates and completes tenant-scoped follow-ups with an audit event", async () => {
    const { pool, calls } = createFollowUpCrudPool();
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-follow-up-crud-success", userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxFollowUpRouter(pool as never));

    const listed = await request(app).get("/store/follow-ups")
      .query({ tenantId, status: "open", customerId });
    expect(listed.status).toBe(200);
    expect(listed.body.followUps).toHaveLength(1);
    expect(listed.body.followUps[0]).toMatchObject({
      followUpId: "00000000-0000-4000-8000-000000000031",
      customerId, title: "Call back", status: "open",
      dueAt: "2026-12-20T10:00:00.000Z"
    });
    const listQuery = calls.find(call => call.sql.includes("FROM customer_follow_ups") && call.sql.includes("ORDER BY"));
    expect(listQuery?.values).toEqual([tenantId, "open", customerId]);
    expect(listQuery?.sql).toContain("WHERE tenant_id = $1");

    const created = await request(app).post("/store/follow-ups").query({ tenantId })
      .send({ customerId, title: "Call back", dueAt: "2028-02-29T10:00:00Z", notes: "Seller reminder" });
    expect(created.status).toBe(201);
    const insert = calls.find(call => call.sql.includes("INSERT INTO customer_follow_ups"));
    expect(insert?.values).toEqual([
      expect.any(String), tenantId, customerId, "Call back", "2028-02-29T10:00:00.000Z", "Seller reminder"
    ]);
    expect(insert?.sql).toContain("WHERE tenant_id = $2 AND customer_id = $3::uuid AND archived_at IS NULL");

    const updated = await request(app).patch("/store/follow-ups/00000000-0000-4000-8000-000000000031")
      .query({ tenantId }).send({ status: "completed" });
    expect(updated.status).toBe(200);
    const update = calls.find(call => call.sql.includes("UPDATE customer_follow_ups"));
    expect(update?.values).toEqual(["completed", "00000000-0000-4000-8000-000000000031", tenantId]);
    expect(update?.sql).toContain("tenant_id = $3");
    expect(calls.filter(call => call.sql.includes("INSERT INTO security_audit_events"))).toHaveLength(2);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
  });

  it("denies viewer follow-up mutations before issuing an insert", async () => {
    const { pool, calls } = createFollowUpCrudPool("viewer");
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-follow-up-viewer-denied", userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxFollowUpRouter(pool as never));
    const response = await request(app).post("/store/follow-ups").query({ tenantId })
      .send({ customerId, title: "Call back", dueAt: "2028-02-29T10:00:00Z" });
    expect(response.status).toBe(404);
    expect(calls.some(call => call.sql.includes("INSERT INTO customer_follow_ups"))).toBe(false);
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
