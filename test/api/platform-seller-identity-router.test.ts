import express from "express";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createPlatformSellerIdentityRouter } from "../../src/api/platform-seller-identity-router.js";
import { createTestPlatformFinancePrincipal } from "../security/test-principal.js";

const actor = "10000000-0000-4000-8000-000000000001";
const seller = "10000000-0000-4000-8000-000000000002";
const tenantId = "seller-tenant";
const digest = "a".repeat(64);
const policy = { requiredAcr: "urn:rinovyx:loa:2", requiredAmr: "otp", maxAgeSeconds: 300 };

async function trustedApp(pool: any) {
  const principal = await createTestPlatformFinancePrincipal({
    issuer: "https://issuer.example.test",
    audience: "infinyx-api",
    subject: "platform-reviewer",
    userId: actor
  });
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(createPlatformSellerIdentityRouter(pool, policy));
  return app;
}

describe("platform seller identity verification route", () => {
  it("requires a trusted authenticated principal before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformSellerIdentityRouter(pool as any, policy));
    const response = await request(app).post("/seller-identity-verifications")
      .send({ tenantId, sellerUserId: seller, evidenceReferenceDigest: digest });
    expect(response.status).toBe(401);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed or caller-supplied identity references before database access", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = await trustedApp(pool);
    const response = await request(app).post("/seller-identity-verifications")
      .send({ tenantId, sellerUserId: seller, verificationRef: "caller-chosen", evidenceReferenceDigest: digest });
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("records a manual review digest and returns only a server-generated opaque reference", async () => {
    const calls: Array<{ sql: string; values?: unknown[] }> = [];
    const client = {
      query: vi.fn(async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values });
        if (sql.includes("platform_check_permission")) return { rows: [{ decision: "allowed" }] };
        if (sql.includes("platform_record_seller_identity_verification")) {
          return { rows: [{ result: {
            kind: "verified", verificationRef: values?.[3],
            verifiedAt: "2026-12-24T10:00:00.000Z"
          } }] };
        }
        return { rows: [] };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const app = await trustedApp(pool);
    const response = await request(app).post("/seller-identity-verifications")
      .send({ tenantId, sellerUserId: seller, evidenceReferenceDigest: digest });
    expect(response.status).toBe(201);
    expect(response.body.verificationRef).toMatch(/^[0-9a-f-]{36}$/u);
    const functionCall = calls.find(item => item.sql.includes("platform_record_seller_identity_verification"));
    expect(functionCall?.values).toEqual([
      actor, tenantId, seller, expect.any(String), "manual_document_review", digest
    ]);
    expect(client.query).toHaveBeenCalledWith("COMMIT");
    expect(client.release).toHaveBeenCalledWith(undefined);
  });
});
