import { createHmac, timingSafeEqual } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createAuthenticatedPrincipalResolver,
  createWebSessionAuthenticatedPrincipal
} from "../../src/core/authenticated-principal.js";
import { markVerifiedExternalIdentity } from "../../src/core/oidc-jwks-verifier.js";
import { markVerifiedWebSession } from "../../src/core/verified-web-session.js";
import {
  createPlatformFinanceMfaAssertionIssuer,
  type PlatformFinanceMfaAssertionIssuerOptions
} from "../../src/security/platform-finance-mfa-assertion.js";
import type { PlatformFinanceMfaPolicy } from "../../src/security/mfa-assurance.js";

const now = new Date("2026-12-10T20:00:00.000Z");
const nowSeconds = Math.floor(now.getTime() / 1000);
const key = Buffer.alloc(32, 41);
const policy: PlatformFinanceMfaPolicy = {
  requiredAcr: "urn:rinovyx:loa:2",
  requiredAmr: "otp",
  maxAgeSeconds: 300
};
const userId = "10000000-0000-4000-8000-000000000001";
const issuer = "https://identity.infinyx.test";
const sessionDigest = Buffer.alloc(32, 17).toString("hex");

function principal(authTime = nowSeconds - 30) {
  const session = markVerifiedWebSession({
    sessionBindingDigest: sessionDigest,
    userId,
    issuer,
    subject: "finance-staff-1",
    idleExpiresAt: new Date(now.getTime() + 60_000),
    absoluteExpiresAt: new Date(now.getTime() + 300_000),
    mfaAssurance: {
      authTime,
      acr: "urn:rinovyx:loa:2",
      amr: ["pwd", "otp"]
    }
  });
  return createWebSessionAuthenticatedPrincipal(session, "infinyx-api", now);
}

function issuerOptions(overrides: Partial<PlatformFinanceMfaAssertionIssuerOptions> = {}) {
  return {
    keyId: "finance-key-2026-12",
    signingKey: key,
    audience: "infinyx-platform-finance-db",
    mfaPolicy: policy,
    now: () => now,
    ...overrides
  };
}

function issue(
  p = principal(),
  overrides: Partial<Parameters<ReturnType<typeof createPlatformFinanceMfaAssertionIssuer>["issue"]>[0]> = {}
) {
  const service = createPlatformFinanceMfaAssertionIssuer(issuerOptions());
  return service.issue({
    principal: p,
    permission: "platform.finance.payment.read",
    operation: "platform_list_payment_submissions",
    resourceId: null,
    transactionId: "742019",
    backendPid: 1842,
    ...overrides
  });
}

describe("platform finance MFA assertion issuer", () => {
  it("signs fixed claims bound to the trusted session, permission, operation and PostgreSQL transaction", () => {
    const assertion = issue();
    const claims = JSON.parse(assertion.payload) as Record<string, unknown>;
    const expected = createHmac("sha256", key).update(assertion.payload, "utf8").digest();
    const supplied = Buffer.from(assertion.signature, "base64url");

    expect(timingSafeEqual(expected, supplied)).toBe(true);
    expect(claims).toMatchObject({
      v: 1,
      kid: "finance-key-2026-12",
      iss: "infinyx-platform-finance-api",
      aud: "infinyx-platform-finance-db",
      user_id: userId,
      oidc_issuer: issuer,
      oidc_subject: "finance-staff-1",
      api_audience: ["infinyx-api"],
      session_binding: sessionDigest,
      permission: "platform.finance.payment.read",
      operation: "platform_list_payment_submissions",
      resource_id: null,
      auth_time: nowSeconds - 30,
      acr: "urn:rinovyx:loa:2",
      amr: ["pwd", "otp"],
      iat: nowSeconds,
      exp: nowSeconds + 20,
      xid: "742019",
      pid: 1842
    });
    expect(typeof claims.jti).toBe("string");
    expect(assertion.signature).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(assertion.payload).not.toContain(key.toString("hex"));
  });

  it("binds resource operations to the exact resource identifier", () => {
    const resourceId = "10000000-0000-4000-8000-000000000099";
    const claims = JSON.parse(issue(principal(), {
      permission: "platform.finance.payment.verify",
      operation: "platform_verify_payment",
      resourceId
    }).payload) as Record<string, unknown>;
    expect(claims).toMatchObject({
      permission: "platform.finance.payment.verify",
      operation: "platform_verify_payment",
      resource_id: resourceId
    });
  });

  it("rejects principals without trusted server-side session binding or fresh MFA", () => {
    const external = markVerifiedExternalIdentity({
      issuer,
      subject: "finance-staff-1",
      audience: ["infinyx-api"],
      expiresAt: nowSeconds + 300
    });
    const bearerPrincipal = createAuthenticatedPrincipalResolver(() => userId)(external);
    expect(() => issue(bearerPrincipal)).toThrow();
    expect(() => issue(principal(nowSeconds - 301))).toThrow();
  });

  it("rejects invalid permission, operation, resource, transaction and backend bindings", () => {
    expect(() => issue(principal(), {
      permission: "platform.access.manage" as never
    })).toThrow();
    expect(() => issue(principal(), { operation: "caller supplied operation" })).toThrow();
    expect(() => issue(principal(), { resourceId: "not-a-uuid" })).toThrow();
    expect(() => issue(principal(), { transactionId: "0" })).toThrow();
    expect(() => issue(principal(), { backendPid: 0 })).toThrow();
  });

  it("caps assertion lifetime and never outlives the authenticated session or MFA freshness", () => {
    const shortSession = markVerifiedWebSession({
      sessionBindingDigest: sessionDigest,
      userId,
      issuer,
      subject: "finance-staff-1",
      idleExpiresAt: new Date(now.getTime() + 8_000),
      absoluteExpiresAt: new Date(now.getTime() + 8_000),
      mfaAssurance: {
        authTime: nowSeconds - 295,
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    });
    const shortPrincipal = createWebSessionAuthenticatedPrincipal(shortSession, "infinyx-api", now);
    const claims = JSON.parse(issue(shortPrincipal).payload) as { exp: number };
    expect(claims.exp).toBe(nowSeconds + 5);
  });

  it("rejects invalid key configuration and excessive assertion lifetime", () => {
    expect(() => createPlatformFinanceMfaAssertionIssuer(
      issuerOptions({ signingKey: Buffer.alloc(31) })
    )).toThrow(TypeError);
    expect(() => createPlatformFinanceMfaAssertionIssuer(
      issuerOptions({ keyId: "../key" })
    )).toThrow(TypeError);
    expect(() => createPlatformFinanceMfaAssertionIssuer(
      issuerOptions({ maxLifetimeSeconds: 31 })
    )).toThrow(TypeError);
  });
});
