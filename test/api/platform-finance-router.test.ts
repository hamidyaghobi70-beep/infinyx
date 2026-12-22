import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createPlatformFinanceRouter } from "../../src/api/platform-finance-router.js";
import { markVerifiedWebSession } from "../../src/core/verified-web-session.js";
import { createWebSessionAuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";

describe("platform finance API boundary", () => {
  it("rejects unauthenticated finance reads before acquiring a database connection", async () => {
    const pool = {
      connect: vi.fn(),
      query: vi.fn()
    };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));

    const response = await request(app).get("/finance/settlements");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated payment queue reads before acquiring a database connection", async () => {
    const pool = {
      connect: vi.fn(),
      query: vi.fn()
    };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));

    const response = await request(app).get("/finance/payment-submissions");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated due commission review reads before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app).get("/finance/commission-reviews");
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects financial mutations without fresh MFA before acquiring a database connection", async () => {
    const now = new Date("2026-12-07T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "finance-staff",
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 300_000),
      mfaAssurance: {
        authTime: Math.floor(now.getTime() / 1000) - 301,
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const principal = createWebSessionAuthenticatedPrincipal(session, "infinyx-api", now);
    const client = {
      query: vi.fn(async (sql: string) => sql.includes("platform_check_permission")
        ? { rows: [{ decision: "allowed" }], rowCount: 1 }
        : { rows: [], rowCount: 0 }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never, {
      requiredAcr: "urn:rinovyx:loa:2", requiredAmr: "otp", maxAgeSeconds: 300
    }, () => now));

    const response = await request(app)
      .post("/finance/payment-submissions/10000000-0000-4000-8000-000000000099/verify")
      .send({});

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("mfa_step_up_required");
    expect(response.body.stepUpPath).toBe("/auth/login?step_up=platform-finance");
    expect(pool.connect).toHaveBeenCalledOnce();
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("platform_verify_payment"),
      expect.anything()
    );
  });

  it("rejects unauthenticated finance capability reads before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));

    const response = await request(app).get("/finance/capabilities");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed payment identifiers before acquiring a database connection", async () => {
    const pool = {
      connect: vi.fn(),
      query: vi.fn()
    };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = { userId: "not-a-trusted-principal" };
      next();
    });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));

    const response = await request(app).get("/finance/payment-submissions/not-a-uuid");

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_payment_submission_id" });
    expect(pool.connect).not.toHaveBeenCalled();
  });
  it("rejects unauthenticated manual deposit declaration queue reads before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app).get("/finance/deposit-declarations");
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed manual deposit declaration identifiers before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = { userId: "not-a-trusted-principal" };
      next();
    });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app).get("/finance/deposit-declarations/not-a-uuid");
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_deposit_declaration_id" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("requires fresh finance MFA before manual deposit verification", async () => {
    const now = new Date("2026-12-21T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "finance-staff",
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 300_000),
      mfaAssurance: {
        authTime: Math.floor(now.getTime() / 1000) - 301,
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const principal = createWebSessionAuthenticatedPrincipal(session, "infinyx-api", now);
    const client = {
      query: vi.fn(async (sql: string) => sql.includes("platform_check_permission")
        ? { rows: [{ decision: "allowed" }], rowCount: 1 }
        : { rows: [], rowCount: 0 }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never, {
      requiredAcr: "urn:rinovyx:loa:2", requiredAmr: "otp", maxAgeSeconds: 300
    }, () => now));
    const response = await request(app)
      .post("/finance/deposit-declarations/10000000-0000-4000-8000-000000000099/verify")
      .send({});
    expect(response.status).toBe(403);
    expect(response.body.error).toBe("mfa_step_up_required");
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("platform_verify_deposit_payment_declaration"),
      expect.anything()
    );
  });

  it("rejects empty or control-character manual deposit rejection reasons before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = { userId: "not-a-trusted-principal" };
      next();
    });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const invalid = await request(app)
      .post("/finance/deposit-declarations/10000000-0000-4000-8000-000000000099/reject")
      .send({ reason: "bad\u0000reason" });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: "invalid_rejection_reason" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated manual deposit refund recording before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app)
      .post("/finance/deposit-refunds/10000000-0000-4000-8000-000000000099/record")
      .send({ refundReference: "refund-1234" });
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed manual refund references before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = { userId: "not-a-trusted-principal" };
      next();
    });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app)
      .post("/finance/deposit-refunds/10000000-0000-4000-8000-000000000099/record")
      .send({ refundReference: "x" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_refund_reference" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("requires fresh finance MFA before recording a buyer deposit refund", async () => {
    const now = new Date("2026-12-23T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "finance-staff",
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 300_000),
      mfaAssurance: {
        authTime: Math.floor(now.getTime() / 1000) - 301,
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const principal = createWebSessionAuthenticatedPrincipal(session, "infinyx-api", now);
    const client = {
      query: vi.fn(async (sql: string) => sql.includes("platform_check_permission")
        ? { rows: [{ decision: "allowed" }], rowCount: 1 }
        : { rows: [], rowCount: 0 }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never, {
      requiredAcr: "urn:rinovyx:loa:2", requiredAmr: "otp", maxAgeSeconds: 300
    }, () => now));

    const response = await request(app)
      .post("/finance/deposit-refunds/10000000-0000-4000-8000-000000000099/record")
      .send({ refundReference: "refund-1234" });

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("mfa_step_up_required");
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("platform_record_rinovyx_deposit_refund"),
      expect.anything()
    );
  });

});
