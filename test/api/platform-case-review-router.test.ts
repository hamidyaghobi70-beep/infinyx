import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createPlatformCaseReviewRouter } from "../../src/api/platform-case-review-router.js";
import { markVerifiedWebSession } from "../../src/core/verified-web-session.js";
import { createWebSessionAuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";

const USER_ID = "10000000-0000-4000-8000-000000000001";
const CASE_ID = "10000000-0000-4000-8000-000000000099";
const NOW = new Date("2026-12-20T10:00:00.000Z");

function principal() {
  const session = markVerifiedWebSession({
    userId: USER_ID,
    issuer: "https://identity.infinyx.test",
    subject: "platform-case-reviewer",
    idleExpiresAt: new Date(NOW.getTime() + 60_000),
    absoluteExpiresAt: new Date(NOW.getTime() + 300_000),
    mfaAssurance: {
      authTime: Math.floor(NOW.getTime() / 1000),
      acr: "urn:rinovyx:loa:2",
      amr: ["pwd", "otp"]
    }
  });
  return createWebSessionAuthenticatedPrincipal(session, "infinyx-api", NOW);
}

function appWith(pool: { connect: ReturnType<typeof vi.fn>; query: ReturnType<typeof vi.fn> }, authenticated = true) {
  const app = express();
  app.use((_, response, next) => {
    if (authenticated) response.locals.authenticatedPrincipal = principal();
    next();
  });
  app.use(express.json());
  app.use(createPlatformCaseReviewRouter(pool as never));
  return app;
}

describe("platform customer-case read-only review API", () => {
  it("rejects unauthenticated queue reads before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const response = await request(appWith(pool, false)).get("/customer-cases");
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects invalid limits before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const response = await request(appWith(pool)).get("/customer-cases?limit=101");
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_customer_case_limit" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed case identifiers before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const response = await request(appWith(pool)).get("/customer-cases/not-a-uuid");
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_customer_case_id" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("returns the bounded database read model and uses no caller-supplied tenant selector", async () => {
    const caseRecord = {
      caseId: CASE_ID, tenantId: "tenant-a", orderId: "10000000-0000-4000-8000-000000000002",
      caseType: "complaint", reasonCode: "delivery_issue", state: "open",
      sellerResponseCode: null, buyerResponseCode: null,
      submittedAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z", closedAt: null
    };
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "allowed" }], rowCount: 1 };
        if (sql.includes("platform_list_customer_cases")) return { rows: [{ result: { cases: [caseRecord] } }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };

    const response = await request(appWith(pool))
      .get("/customer-cases?limit=25&tenantId=attacker-selected-tenant");

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.body).toEqual({ cases: [caseRecord] });
    expect(client.query).toHaveBeenCalledWith(
      "SELECT public.platform_list_customer_cases($1::uuid, $2::integer, $3::uuid) AS result",
      [USER_ID, 25, expect.any(String)]
    );
    expect(client.query).not.toHaveBeenCalledWith(expect.stringContaining("SELECT * FROM"), expect.anything());
    expect(client.query).toHaveBeenCalledWith("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("returns one case with event history through the dedicated database function", async () => {
    const caseRecord = { caseId: CASE_ID, tenantId: "tenant-a", history: [{ actor: "buyer", event: "case_submitted" }] };
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "allowed" }], rowCount: 1 };
        if (sql.includes("platform_get_customer_case")) return { rows: [{ result: caseRecord }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };

    const response = await request(appWith(pool)).get(`/customer-cases/${CASE_ID}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ customerCase: caseRecord });
    expect(client.query).toHaveBeenCalledWith(
      "SELECT public.platform_get_customer_case($1::uuid, $2::uuid, $3::uuid) AS result",
      [USER_ID, CASE_ID, expect.any(String)]
    );
    expect(client.query).toHaveBeenCalledWith("COMMIT");
  });

  it("records a denied permission and returns a non-enumerating response", async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "permission_missing" }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const response = await request(appWith(pool)).get("/customer-cases");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "platform_resource_not_found" });
    expect(client.query).toHaveBeenCalledWith(
      "SELECT public.platform_record_authorization_denial($1::uuid, $2, $3)",
      [USER_ID, "platform.customer.case.read", "permission_missing"]
    );
    expect(client.query).toHaveBeenCalledWith("COMMIT");
  });

  it("returns not found for a case absent from the platform read model", async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "allowed" }], rowCount: 1 };
        if (sql.includes("platform_get_customer_case")) return { rows: [{ result: null }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const response = await request(appWith(pool)).get(`/customer-cases/${CASE_ID}`);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "customer_case_not_found" });
  });
});
