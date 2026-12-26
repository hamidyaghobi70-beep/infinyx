import express from "express";
import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createRinovyxSellerTermsRouter } from "../../src/api/rinovyx-seller-terms-router.js";
import { createTestPrincipal } from "../security/test-principal.js";
import { RINOVYX_COMMISSION_POLICY_V11_TERMS_DIGEST, RINOVYX_COMMISSION_POLICY_V11_VERSION } from "../../src/core/rinovyx-commission-terms.js";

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

  it("records an acceptance only with current contract, exact OTP proof and preserved identity timestamps", async () => {
    const phone = "+989121234567";
    const phoneKey = randomBytes(32);
    const phoneFingerprint = createHmac("sha256", phoneKey).update(phone, "utf8").digest("hex");
    const verifiedAt = "2026-12-24 09:59:45.123000+00";
    const identityVerifiedAt = "2026-12-24 09:58:30.123456+00";
    const identityRef = "10000000-0000-4000-8000-000000000088";
    const otpEventId = "10000000-0000-4000-8000-000000000099";
    const contractVersion = "rinovyx-approved-seller-terms-v1";
    const contractSha256 = "a".repeat(64);
    const snapshot = "approved seller contract ".repeat(80);
    const acceptanceId = "10000000-0000-4000-8000-000000000077";
    const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
    const client = {
      query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
        calls.push({ sql, values });
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{ membership_id: "membership-1", role: "owner", generation: 1, version: "1" }], rowCount: 1 };
        }
        if (sql.includes("rinovyx_store_deposit_terms_acceptances")) return { rows: [], rowCount: 0 };
        if (sql.includes("FROM public.rinovyx_deposit_contract_versions")) {
          return { rows: [{ contract_version: contractVersion, contract_snapshot: snapshot, contract_sha256: contractSha256 }], rowCount: 1 };
        }
        if (sql.includes("FROM public.rinovyx_commission_policy_versions")) {
          return { rows: [{ terms_digest: RINOVYX_COMMISSION_POLICY_V11_TERMS_DIGEST }], rowCount: 1 };
        }
        if (sql.includes("FROM public.rinovyx_store_commission_policy_acceptances")) {
          return { rows: [{ acceptance_id: "10000000-0000-4000-8000-000000000066" }], rowCount: 1 };
        }
        if (sql.includes("FROM public.rinovyx_seller_identity_verifications")) {
          return { rows: [{ verification_ref: identityRef, verified_at: identityVerifiedAt }], rowCount: 1 };
        }
        if (sql.includes("FROM public.rinovyx_phone_otp_challenges")) {
          return { rows: [{ verified_at: verifiedAt, consumed_at: verifiedAt, phone_fingerprint: phoneFingerprint }], rowCount: 1 };
        }
        if (sql.includes("rinovyx_accept_store_deposit_terms")) {
          return { rows: [{ acceptance_id: values?.[2] ?? acceptanceId }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: values?.[0] }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn()
    };
    const pool = { connect: vi.fn(async () => client), query: vi.fn() };
    const secrets = { challengeHmacKey: randomBytes(32), phoneFingerprintHmacKey: phoneKey };
    const app = await trustedApp(pool, secrets);
    const response = await request(app).post("/seller/deposit-terms/accept")
      .query({ tenantId })
      .send({
        contractVersion,
        contractSha256,
        commissionPolicyVersion: RINOVYX_COMMISSION_POLICY_V11_VERSION,
        commissionTermsDigest: RINOVYX_COMMISSION_POLICY_V11_TERMS_DIGEST,
        otpEventId,
        phoneE164: phone
      });
    expect(response.status).toBe(201);
    expect(response.body.status).toBe("accepted");
    const acceptCall = calls.find(call => call.sql.includes("rinovyx_accept_store_deposit_terms"));
    expect(acceptCall?.values?.[11]).toBe(identityVerifiedAt);
    expect(acceptCall?.values?.[12]).toBe(verifiedAt);
    expect(JSON.stringify(acceptCall?.values)).not.toContain(phone);
    expect(JSON.stringify(calls)).not.toContain(phone);
    expect(calls.some(call => call.sql === "COMMIT")).toBe(true);
    expect(client.release).toHaveBeenCalled();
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
        commissionPolicyVersion: "rinovyx-flat-7-percent-eight-approved-categories-v7",
        commissionTermsDigest: RINOVYX_COMMISSION_POLICY_V11_TERMS_DIGEST,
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
