import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createTenantRouter } from "../../src/api/tenant-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

describe("tenant profile API boundary", () => {
  it("rejects requests without a trusted authenticated principal", async () => {
    const app = express();
    app.use(createTenantRouter(unusedPool as never));

    const response = await request(app)
      .get("/tenant/profile")
      .query({ tenantId: "tenant-a" });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });

  it("rejects malformed tenant selectors before database access", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-profile-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(createTenantRouter(unusedPool as never));

    const response = await request(app)
      .get("/tenant/profile")
      .query({ tenantId: " " });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_tenant_selector" });
  });
  it("rejects member listing without a trusted principal", async () => {
    const app = express();
    app.use(createTenantRouter(unusedPool as never));
    const response = await request(app)
      .get("/tenant/members")
      .query({ tenantId: "tenant-a" });
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });

  it("returns only seller-facing membership fields and excludes internal identity metadata", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-members-redaction-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const statements: string[] = [];
    const client = {
      async query(sql: string) {
        statements.push(sql);
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return {
            rows: [{
              membership_id: "00000000-0000-4000-8000-000000000001",
              role: "owner", generation: 1, version: "1"
            }],
            rowCount: 1
          };
        }
        if (sql.includes("DISTINCT ON (user_id)")) {
          return {
            rows: [{
              membership_id: "00000000-0000-4000-8000-000000000002",
              user_id: "00000000-0000-4000-8000-000000000099",
              role: "editor", status: "active", generation: 4, version: "9"
            }],
            rowCount: 1
          };
        }
        return { rows: [], rowCount: 1 };
      },
      release() {}
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(createTenantRouter(pool as never));

    const response = await request(app)
      .get("/tenant/members")
      .query({ tenantId: "tenant-a" });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers.pragma).toBe("no-cache");
    expect(response.body).toEqual({
      members: [{
        role: "editor",
        status: "active"
      }]
    });
    for (const field of ["membershipId", "userId", "generation", "version"]) {
      expect(response.body.members[0]).not.toHaveProperty(field);
    }
    const listingQuery = statements.find(sql => sql.includes("DISTINCT ON (user_id)"));
    expect(listingQuery).toContain("SELECT DISTINCT ON (user_id) role, status");
    expect(listingQuery).toContain("ORDER BY user_id, generation DESC");
    expect(listingQuery).not.toContain("SELECT membership_id");
  });

  it("rejects malformed membership identifiers before database access", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-members-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createTenantRouter(unusedPool as never));

    const response = await request(app)
      .patch("/tenant/members/not-a-uuid/status")
      .query({ tenantId: "tenant-a" })
      .send({ status: "suspended" });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_membership_id" });
  });

  it("rejects unsupported membership states before database access", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-members-state-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createTenantRouter(unusedPool as never));

    const response = await request(app)
      .patch("/tenant/members/00000000-0000-4000-8000-000000000002/status")
      .query({ tenantId: "tenant-a" })
      .send({ status: "owner" });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_membership_status" });
  });


  it("creates a Store and its initial owner membership in one tenant-scoped transaction", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-onboarding-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string, values?: readonly unknown[]) {
        calls.push({ sql, values });
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createTenantRouter(pool as never));

    const response = await request(app).post("/tenant").send({ name: "فروشگاه آزمایشی", currencyCode: "IRR" });
    expect(response.status).toBe(201);
    expect(response.body.role).toBe("owner");
    expect(response.body.tenantId).toMatch(/^[0-9a-f-]{36}$/iu);
    expect(calls.map(call => call.sql)).toEqual([
      "BEGIN",
      "SELECT set_config('app.user_id', $1, true)",
      "SELECT set_config('app.tenant_id', $1, true)",
      "INSERT INTO tenants (id, name, timezone, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, $3, $4, $5)",
      expect.stringContaining("INSERT INTO tenant_memberships"),
      expect.stringContaining("INSERT INTO security_audit_events"),
      "COMMIT"
    ]);
    expect(calls[1]?.values).toEqual([principal.userId]);
    expect(calls[2]?.values).toEqual([response.body.tenantId]);
    expect(calls[3]?.values).toEqual([response.body.tenantId, "فروشگاه آزمایشی", "UTC", "IRR", 0]);
    expect(calls[4]?.values).toEqual([response.body.tenantId, principal.userId, principal.userId]);
    expect(releaseCount).toBe(1);
  });

  it("rejects malformed seller referral codes before acquiring a database connection", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "tenant-referral-invalid-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(express.json());
    app.use(createTenantRouter(unusedPool as never));
    const response = await request(app).post("/tenant")
      .send({ name: "فروشگاه", currencyCode: "IRR", referralCode: "not-a-code" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_seller_referral_code" });
  });

  it("records valid seller referral attribution in the same onboarding transaction", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "tenant-referral-valid-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const calls: string[] = [];
    let released = 0;
    const client = {
      async query(sql: string) {
        calls.push(sql);
        return sql.includes("rinovyx_record_seller_referral_signup")
          ? { rows: [{ recorded: true }], rowCount: 1 }
          : { rows: [], rowCount: 1 };
      },
      release() { released += 1; }
    };
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(express.json());
    app.use(createTenantRouter({ connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) } as never));
    const response = await request(app).post("/tenant")
      .send({ name: "فروشگاه دعوت‌شده", currencyCode: "IRR", referralCode: "A".repeat(16) });
    expect(response.status).toBe(201);
    expect(calls.some(sql => sql.includes("rinovyx_record_seller_referral_signup"))).toBe(true);
    expect(calls.at(-1)).toBe("COMMIT");
    expect(released).toBe(1);
  });

  it("rolls back seller onboarding when a supplied referral code cannot be attributed", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "tenant-referral-rejected-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const calls: string[] = [];
    const client = {
      async query(sql: string) {
        calls.push(sql);
        return sql.includes("rinovyx_record_seller_referral_signup")
          ? { rows: [{ recorded: false }], rowCount: 1 }
          : { rows: [], rowCount: 1 };
      },
      release() {}
    };
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(express.json());
    app.use(createTenantRouter({ connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) } as never));
    const response = await request(app).post("/tenant")
      .send({ name: "فروشگاه دعوت‌شده", currencyCode: "IRR", referralCode: "B".repeat(16) });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_seller_referral_code" });
    expect(calls.at(-1)).toBe("ROLLBACK");
    expect(calls).not.toContain("COMMIT");
  });

  it("rejects invalid Store onboarding fields before acquiring a database connection", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "tenant-onboarding-invalid-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createTenantRouter(unusedPool as never));

    const invalidTimezone = await request(app).post("/tenant")
      .send({ name: "فروشگاه", timezone: "Not/A_Timezone", currencyCode: "IRR" });
    const forgedOwner = await request(app).post("/tenant")
      .send({ name: "فروشگاه", currencyCode: "IRR", userId: "00000000-0000-4000-8000-000000000002" });
    const invalidCurrency = await request(app).post("/tenant")
      .send({ name: "فروشگاه", currencyCode: "XXX" });
    expect(invalidTimezone.status).toBe(400);
    expect(invalidTimezone.body).toEqual({ error: "invalid_store_timezone" });
    expect(forgedOwner.status).toBe(400);
    expect(forgedOwner.body).toEqual({ error: "invalid_tenant" });
    expect(invalidCurrency.status).toBe(400);
    expect(invalidCurrency.body).toEqual({ error: "invalid_store_currency" });
  });

});
