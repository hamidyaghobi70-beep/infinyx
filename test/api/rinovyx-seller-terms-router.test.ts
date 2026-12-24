import express from "express";
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createRinovyxSellerTermsRouter } from "../../src/api/rinovyx-seller-terms-router.js";
import { createTestPrincipal } from "../security/test-principal.js";
import { RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST } from "../../src/core/rinovyx-commission-terms.js";

const userId = "10000000-0000-4000-8000-000000000001";
const tenantId = "seller-terms-tenant";

async function trustedApp(pool: any, secrets?: any) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.example.test",
    audience: "infinyx-api",
    subject: "seller-owner",
    userId
  });
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(createRinovyxSellerTermsRouter(pool, secrets));
  return app;
}

function tenantPool() {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const client = {
    query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{ membership_id: "membership-1", role: "owner", generation: 1, version: "1" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }),
    release: vi.fn()
  };
  return {
    pool: { connect: vi.fn(async () => client), query: vi.fn() },
    client,
    calls
  };
}

describe("RINOVYX gated seller deposit terms API", () => {
  it("does not expose seller terms to an unauthenticated caller", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(createRinovyxSellerTermsRouter(pool as any));
    const response = await request(app).get("/seller/deposit-terms").query({ tenantId });
    expect(response.status).toBe(401);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("fails closed while no legally approved immutable contract version is published", async () => {
    const { pool, client, calls } = tenantPool();
    const app = await trustedApp(pool);
    const response = await request(app).get("/seller/deposit-terms").query({ tenantId });
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("seller_deposit_contract_not_published");
    expect(calls.some(call => call.sql.includes("rinovyx_deposit_contract_versions"))).toBe(true);
    expect(client.release).toHaveBeenCalled();
  });

  it("does not attempt acceptance without a configured phone verification secret", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = await trustedApp(pool);
    const response = await request(app).post("/seller/deposit-terms/accept")
      .query({ tenantId })
      .send({});
    expect(response.status).toBe(503);
    expect(response.body.error).toBe("seller_terms_acceptance_unavailable");
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects acceptance until an immutable contract version is published, even with OTP secrets", async () => {
    const { pool, client, calls } = tenantPool();
    const secrets = {
      challengeHmacKey: randomBytes(32),
      phoneFingerprintHmacKey: randomBytes(32)
    };
    const app = await trustedApp(pool, secrets);
    const response = await request(app).post("/seller/deposit-terms/accept")
      .query({ tenantId })
      .send({
        contractVersion: "rinovyx-approved-seller-terms-v1",
        contractSha256: "a".repeat(64),
        commissionPolicyVersion: "rinovyx-flat-7-percent-universal-categories-v5",
        commissionTermsDigest: RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST,
        otpEventId: "10000000-0000-4000-8000-000000000099",
        phoneE164: "+989121234567"
      });
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("seller_deposit_contract_changed");
    expect(calls.some(call => call.sql.includes("rinovyx_store_deposit_terms_acceptances"))).toBe(true);
    expect(calls.some(call => call.sql.includes("rinovyx_accept_store_deposit_terms"))).toBe(false);
    expect(client.release).toHaveBeenCalled();
  });
});
