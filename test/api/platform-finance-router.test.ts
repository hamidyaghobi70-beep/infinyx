import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createPlatformFinanceRouter } from "../../src/api/platform-finance-router.js";
import { markVerifiedWebSession } from "../../src/core/verified-web-session.js";
import { createWebSessionAuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";

describe("platform finance API boundary", () => {
  it("rejects unauthenticated buyer wallet credit approvals before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app)
      .post("/finance/buyer-wallet-credit-approvals")
      .send({});
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed buyer wallet credit approval input before acquiring a database connection", async () => {
    const now = new Date("2026-12-24T10:00:00.000Z");
    const principal = createWebSessionAuthenticatedPrincipal(markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "finance-staff",
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 300_000),
      mfaAssurance: { authTime: Math.floor(now.getTime() / 1000), acr: "urn:rinovyx:loa:2", amr: ["pwd", "otp"] }
    }), "infinyx-api", now);
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app)
      .post("/finance/buyer-wallet-credit-approvals")
      .send({ tenantId: "tenant-001", orderId: "not-a-uuid", caseId: "not-a-uuid",
        approvalReason: "eligible case", idempotencyKey: "wallet-credit-approval-20261224-0001" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_buyer_wallet_credit_approval" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("requires fresh finance MFA before approving a buyer wallet credit", async () => {
    const now = new Date("2026-12-24T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "finance-wallet-credit-operator",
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
      .post("/finance/buyer-wallet-credit-approvals")
      .send({
        tenantId: "tenant-001",
        orderId: "10000000-0000-4000-8000-000000000099",
        caseId: "10000000-0000-4000-8000-000000000098",
        approvalReason: "Verified eligible buyer complaint",
        idempotencyKey: "wallet-credit-approval-20261224-0001"
      });
    expect(response.status).toBe(403);
    expect(response.body.error).toBe("mfa_step_up_required");
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("platform_approve_buyer_wallet_credit"),
      expect.anything()
    );
  });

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

  it("retires the legacy seller-paid payment-submission verification route", async () => {
    const principal = await createWebSessionAuthenticatedPrincipal(markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "finance-staff",
      idleExpiresAt: new Date("2026-12-07T10:01:00.000Z"),
      absoluteExpiresAt: new Date("2026-12-07T10:05:00.000Z"),
      mfaAssurance: { authTime: Math.floor(new Date("2026-12-07T10:00:00.000Z").getTime() / 1000), acr: "urn:rinovyx:loa:2", amr: ["pwd", "otp"] }
    }), "infinyx-api", new Date("2026-12-07T10:00:00.000Z"));
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app)
      .post("/finance/payment-submissions/10000000-0000-4000-8000-000000000099/verify")
      .send({});
    expect(response.status).toBe(410);
    expect(response.body).toEqual({ error: "seller_commission_remittance_not_in_v1" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("retires seller commission settlement listing from platform finance", async () => {
    const principal = await createWebSessionAuthenticatedPrincipal(markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "finance-staff",
      idleExpiresAt: new Date("2026-12-07T10:01:00.000Z"),
      absoluteExpiresAt: new Date("2026-12-07T10:05:00.000Z"),
      mfaAssurance: { authTime: Math.floor(new Date("2026-12-07T10:00:00.000Z").getTime() / 1000), acr: "urn:rinovyx:loa:2", amr: ["pwd", "otp"] }
    }), "infinyx-api", new Date("2026-12-07T10:00:00.000Z"));
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app).get("/finance/settlements");
    expect(response.status).toBe(410);
    expect(response.body).toEqual({ error: "seller_commission_remittance_not_in_v1" });
    expect(pool.connect).not.toHaveBeenCalled();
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

  it("retires the legacy seller payment-submission queue", async () => {
    const principal = await createWebSessionAuthenticatedPrincipal(markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "finance-staff",
      idleExpiresAt: new Date("2026-12-07T10:01:00.000Z"),
      absoluteExpiresAt: new Date("2026-12-07T10:05:00.000Z"),
      mfaAssurance: { authTime: Math.floor(new Date("2026-12-07T10:00:00.000Z").getTime() / 1000), acr: "urn:rinovyx:loa:2", amr: ["pwd", "otp"] }
    }), "infinyx-api", new Date("2026-12-07T10:00:00.000Z"));
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app).get("/finance/payment-submissions/not-a-uuid");
    expect(response.status).toBe(410);
    expect(response.body).toEqual({ error: "seller_commission_remittance_not_in_v1" });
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


  it("rejects unauthenticated manual refund evidence uploads before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app)
      .post("/finance/refunds/10000000-0000-4000-8000-000000000099/complete")
      .set("Content-Type", "application/pdf")
      .send(Buffer.from("%PDF-1.7\\n0123456789\\n%%EOF"));
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("requires fresh finance MFA before storing or completing a manual refund", async () => {
    const now = new Date("2026-12-22T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "finance-refund-operator",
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
      .post("/finance/refunds/10000000-0000-4000-8000-000000000099/complete")
      .set("Content-Type", "application/pdf")
      .set("x-rinovyx-tenant-id", "tenant-001")
      .set("x-rinovyx-refund-reference", "refund-001")
      .set("x-rinovyx-bank-transaction-id", "bank-txn-001")
      .set("x-rinovyx-bank-settled-at", "2026-12-22T09:00:00.000Z")
      .set("x-rinovyx-beneficiary-account-ref", "masked:xxxx1234")
      .set("x-rinovyx-transfer-reference", "transfer-001")
      .set("x-rinovyx-review-reason", "Matched bank statement record")
      .set("x-rinovyx-refund-amount-minor-units", "7000")
      .set("x-rinovyx-currency-code", "IRR")
      .set("idempotency-key", "refund-complete-idempotency-001-20261222")
      .send(Buffer.from("%PDF-1.7\\n0123456789\\n%%EOF"));
    expect(response.status).toBe(403);
    expect(response.body.error).toBe("mfa_step_up_required");
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("platform_complete_manual_refund"),
      expect.anything()
    );
  });


  it("rejects unauthenticated manual refund queue reads before acquiring a database connection",async()=>{
    const pool={connect:vi.fn(),query:vi.fn()},app=express();app.use(express.json());app.use(createPlatformFinanceRouter(pool as never));
    const response=await request(app).get("/finance/refunds");
    expect(response.status).toBe(401);expect(response.body).toEqual({error:"unauthorized"});expect(pool.connect).not.toHaveBeenCalled();
  });
  it("rejects malformed manual refund detail identifiers before acquiring a database connection",async()=>{
    const pool={connect:vi.fn(),query:vi.fn()},app=express();
    app.use((_request,response,next)=>{response.locals.authenticatedPrincipal={userId:"not-a-trusted-principal"};next()});
    app.use(express.json());app.use(createPlatformFinanceRouter(pool as never));
    const response=await request(app).get("/finance/refunds/not-a-uuid/refund-001");
    expect(response.status).toBe(400);expect(response.body).toEqual({error:"invalid_refund_reference"});expect(pool.connect).not.toHaveBeenCalled();
  });

  it("reads refund queue and detail only through permission-checked database functions", async () => {
    const now = new Date("2026-12-22T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "refund-operator",
      idleExpiresAt: new Date(now.getTime() + 60_000),
      absoluteExpiresAt: new Date(now.getTime() + 300_000),
      mfaAssurance: {
        authTime: Math.floor(now.getTime() / 1000),
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const principal = createWebSessionAuthenticatedPrincipal(session, "infinyx-api", now);
    const refund = {
      tenantId: "tenant-001",
      orderId: "10000000-0000-4000-8000-000000000099",
      refundReference: "refund-001",
      amountMinorUnits: "7000",
      currencyCode: "IRR",
      beneficiaryAccountRef: "masked:xxxx1234",
      bankTransactionId: null,
      completed: false
    };
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "allowed" }], rowCount: 1 };
        if (sql.includes("platform_list_manual_refunds")) return { rows: [{ result: [refund] }], rowCount: 1 };
        if (sql.includes("platform_get_manual_refund")) return { rows: [{ result: refund }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const app = express();
    app.use((_request, response, next) => { response.locals.authenticatedPrincipal = principal; next(); });
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never, {
      requiredAcr: "urn:rinovyx:loa:2", requiredAmr: "otp", maxAgeSeconds: 300
    }, () => now));

    const queue = await request(app).get("/finance/refunds?limit=100");
    expect(queue.status).toBe(200);
    expect(queue.body.refunds).toEqual([refund]);
    expect(client.query).toHaveBeenCalledWith(
      "SELECT public.platform_list_manual_refunds($1::uuid,$2::integer) AS result",
      [principal.userId, 100]
    );

    const detail = await request(app).get("/finance/refunds/10000000-0000-4000-8000-000000000099/refund-001");
    expect(detail.status).toBe(200);
    expect(detail.body.refund).toEqual(refund);
    expect(client.query).toHaveBeenCalledWith(
      "SELECT public.platform_get_manual_refund($1::uuid,$2::uuid,$3::text) AS result",
      [principal.userId, refund.orderId, refund.refundReference]
    );
  });


  it("rejects unauthenticated private refund evidence reads before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformFinanceRouter(pool as never));
    const response = await request(app).get(
      "/finance/refunds/10000000-0000-4000-8000-000000000099/refund-001/evidence"
    );
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("requires fresh finance MFA before private refund evidence retrieval", async () => {
    const now = new Date("2026-12-22T10:00:00.000Z");
    const session = markVerifiedWebSession({
      userId: "10000000-0000-4000-8000-000000000001",
      issuer: "https://identity.infinyx.test",
      subject: "refund-operator",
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
    const response = await request(app).get(
      "/finance/refunds/10000000-0000-4000-8000-000000000099/refund-001/evidence"
    );
    expect(response.status).toBe(403);
    expect(response.body.error).toBe("mfa_step_up_required");
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("platform_read_manual_refund_evidence"),
      expect.anything()
    );
  });

});
