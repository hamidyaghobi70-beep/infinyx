import express from "express";
import { Readable } from "node:stream";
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

  it("rejects financial mutations without fresh MFA before acquiring a database connection", async () => {
    const now = new Date("2026-12-07T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "finance-staff",
      sessionBindingDigest: Buffer.alloc(32, 18).toString("hex"),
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

  it("rejects control characters in seller payment rejection reasons", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));

    const response = await request(app)
      .post("/finance/buyer-payment-instructions/10000000-0000-4000-8000-000000000099/reject")
      .send({ reason: `Invalid${String.fromCharCode(0)}reason` });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_rejection_reason" });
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

  it("rejects unauthenticated buyer receipt finance reads before database access", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app).get("/finance/buyer-payment-receipts");
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("requires fresh MFA before buyer receipt PII can be listed", async () => {
    const now = new Date("2026-12-09T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.rinovyx.test",
      subject: "finance-staff",
      sessionBindingDigest: Buffer.alloc(32, 18).toString("hex"),
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 300_000),
      mfaAssurance: {
        authTime: Math.floor(now.getTime() / 1000) - 301,
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const principal = createWebSessionAuthenticatedPrincipal(session, "rinovyx-api", now);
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

    const response = await request(app).get("/finance/buyer-payment-receipts");

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("mfa_step_up_required");
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("platform_list_buyer_payment_receipts"),
      expect.anything()
    );
  });

  it("checks finance permission before disclosing receipt storage availability", async () => {
    const now = new Date("2026-12-09T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.rinovyx.test",
      subject: "non-finance-staff",
      sessionBindingDigest: Buffer.alloc(32, 18).toString("hex"),
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 300_000),
      mfaAssurance: {
        authTime: Math.floor(now.getTime() / 1000) - 60,
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const principal = createWebSessionAuthenticatedPrincipal(session, "rinovyx-api", now);
    const client = {
      query: vi.fn(async (sql: string) => sql.includes("platform_check_permission")
        ? { rows: [{ decision: "denied" }], rowCount: 1 }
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
      .get("/finance/buyer-payment-receipts/10000000-0000-4000-8000-000000000099/content");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "platform_resource_not_found" });
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("platform_get_buyer_receipt_content_ref"),
      expect.anything()
    );
  });

  it("serves buyer receipt evidence only as a private sandboxed attachment", async () => {
    const now = new Date("2026-12-09T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.rinovyx.test",
      subject: "finance-staff",
      sessionBindingDigest: Buffer.alloc(32, 18).toString("hex"),
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 300_000),
      mfaAssurance: {
        authTime: Math.floor(now.getTime() / 1000) - 60,
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const principal = createWebSessionAuthenticatedPrincipal(session, "rinovyx-api", now);
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "allowed" }], rowCount: 1 };
        if (sql.includes("pg_current_xact_id")) {
          return { rows: [{ transaction_id: "742019", backend_pid: 1842 }], rowCount: 1 };
        }
        if (sql.includes("platform_get_buyer_receipt_content_ref")) {
          return { rows: [{ result: { objectKey: "10000000-0000-4000-8000-000000000099", mimeType: "application/pdf", byteSize: 3 } }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const media = { store: { openClean: vi.fn(() => Readable.from([Buffer.from("pdf")])) } };
    const assertionIssuer = {
      issue: vi.fn(() => ({ payload: "signed-payload", signature: "signed-signature" }))
    };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never, {
      requiredAcr: "urn:rinovyx:loa:2", requiredAmr: "otp", maxAgeSeconds: 300
    }, () => now, media as never, assertionIssuer as never));

    const response = await request(app)
      .get("/finance/buyer-payment-receipts/10000000-0000-4000-8000-000000000099/content");

    expect(response.status).toBe(200);
    expect(response.headers["content-disposition"]).toBe("attachment");
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["content-security-policy"]).toBe("sandbox; default-src 'none'");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.from(response.body).toString("utf8")).toBe("pdf");
    expect(assertionIssuer.issue).toHaveBeenCalledWith(expect.objectContaining({
      permission: "platform.finance.buyer.payment.read",
      operation: "platform_get_buyer_receipt_content_ref",
      resourceId: "10000000-0000-4000-8000-000000000099",
      transactionId: "742019",
      backendPid: 1842
    }));
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining("platform_get_buyer_receipt_content_ref($1::uuid, $2::uuid, $3::text, $4::text)"),
      ["10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000099", "signed-payload", "signed-signature"]
    );
  });

  it("requires fresh MFA before a buyer receipt can be verified", async () => {
    const now = new Date("2026-12-09T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.rinovyx.test",
      subject: "finance-staff",
      sessionBindingDigest: Buffer.alloc(32, 18).toString("hex"),
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 300_000),
      mfaAssurance: {
        authTime: Math.floor(now.getTime() / 1000) - 301,
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const principal = createWebSessionAuthenticatedPrincipal(session, "rinovyx-api", now);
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
      .post("/finance/buyer-payment-receipts/10000000-0000-4000-8000-000000000099/verify")
      .send({});

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("mfa_step_up_required");
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("platform_review_buyer_payment_receipt"),
      expect.anything()
    );
  });

});
