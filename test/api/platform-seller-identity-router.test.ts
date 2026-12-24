import express from "express";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createPlatformSellerIdentityRouter } from "../../src/api/platform-seller-identity-router.js";
import { createAuthenticatedPrincipalResolver } from "../../src/core/authenticated-principal.js";
import { createOidcJwksPrincipalVerifier } from "../../src/core/oidc-jwks-verifier.js";

const actor = "10000000-0000-4000-8000-000000000001";
const seller = "10000000-0000-4000-8000-000000000002";
const tenantId = "seller-tenant";
const digest = "a".repeat(64);
const policy = { requiredAcr: "urn:rinovyx:mfa", requiredAmr: "otp", maxAgeSeconds: 300 };

function appWith(pool: any, mfa = true) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.authenticatedPrincipal = principal(mfa);
    next();
  });
  app.use(createPlatformSellerIdentityRouter(pool, policy, () => new Date("2026-12-24T10:00:00.000Z")));
  return app;
}
function principal(mfa: boolean) {
  // The router reads only the verified principal's identity and MFA assurance.
  // Tests use the resolver's branded principal to preserve the production trust boundary.
  const resolver = createAuthenticatedPrincipalResolver(() => actor);
  const identity = {
    issuer: "https://issuer.example.test",
    subject: "platform-reviewer",
    audience: ["rinovyx-api"],
    expiresAt: 1893456000
  } as any;
  const value = resolver(identity);
  return mfa ? Object.freeze({ ...value, mfaAssurance: {
    authTime: Math.floor(new Date("2026-12-24T09:59:00.000Z").getTime() / 1000),
    acr: "urn:rinovyx:mfa",
    amr: ["otp"]
  } }) : value;
}

describe("platform seller identity verification route", () => {
  it("fails closed without fresh MFA and never opens a database connection", async () => {
    const pool = { connect: vi.fn() };
    const response = await request(appWith(pool, false)).post("/seller-identity-verifications")
      .send({ tenantId, sellerUserId: seller, evidenceReferenceDigest: digest });
    expect(response.status).toBe(403);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed or caller-supplied identity references", async () => {
    const pool = { connect: vi.fn() };
    const response = await request(appWith(pool)).post("/seller-identity-verifications")
      .send({ tenantId, sellerUserId: seller, verificationRef: "fake", evidenceReferenceDigest: digest });
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("records only a manual review digest and returns the server-generated reference", async () => {
    const calls: Array<{ sql: string; values?: unknown[] }> = [];
    const client = {
      query: vi.fn(async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values });
        if (sql.startsWith("SELECT public.platform_check_permission")) {
          return { rows: [{ decision: "allowed" }] };
        }
        if (sql.startsWith("SELECT public.platform_record_seller_identity_verification")) {
          return { rows: [{ result: {
            kind: "verified", verificationRef: values?.[3], verifiedAt: "2026-12-24T10:00:00.000Z"
          } }] };
        }
        return { rows: [] };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const response = await request(appWith(pool)).post("/seller-identity-verifications")
      .send({ tenantId, sellerUserId: seller, evidenceReferenceDigest: digest });
    expect(response.status).toBe(201);
    expect(response.body.verificationRef).toMatch(/^[0-9a-f-]{36}$/u);
    const functionCall = calls.find(item => item.sql.startsWith("SELECT public.platform_record_seller_identity_verification"));
    expect(functionCall?.values?.[4]).toBe("manual_document_review");
    expect(functionCall?.values?.[5]).toBe(digest);
    expect(JSON.stringify(calls)).not.toContain("nationalId");
    expect(client.query).toHaveBeenCalledWith("COMMIT");
  });
});
