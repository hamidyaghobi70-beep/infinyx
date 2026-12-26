import { describe, expect, it } from "vitest";
import { isFreshPlatformFinanceMfa, parseOidcMfaAssurance, validatePlatformFinanceMfaPolicy } from "../../src/security/mfa-assurance.js";
const policy = { requiredAcr: "urn:rinovyx:loa:2", requiredAmr: "otp", maxAgeSeconds: 300 };
const now = new Date("2026-12-07T10:00:00.000Z");
const fresh = { authTime: Math.floor(now.getTime() / 1000) - 120, acr: policy.requiredAcr, amr: ["pwd", "otp"] };
describe("platform finance MFA assurance", () => {
  it("parses only complete, bounded OIDC assurance claims", () => {
    expect(parseOidcMfaAssurance({ auth_time: fresh.authTime, acr: fresh.acr, amr: fresh.amr })).toEqual(fresh);
    expect(parseOidcMfaAssurance({ auth_time: fresh.authTime, acr: fresh.acr })).toBeUndefined();
    expect(parseOidcMfaAssurance({ auth_time: "recent", acr: fresh.acr, amr: ["otp"] })).toBeUndefined();
    expect(parseOidcMfaAssurance({ auth_time: fresh.authTime, acr: fresh.acr, amr: "pwd otp" }))
      .toEqual(fresh);
    expect(parseOidcMfaAssurance({ auth_time: fresh.authTime, acr: fresh.acr, amr: "pwd  otp" })).toBeUndefined();
    expect(parseOidcMfaAssurance({ auth_time: fresh.authTime, acr: fresh.acr, amr: "pwd otp;admin" })).toBeUndefined();
  });
  it("accepts only configured ACR/AMR values within the freshness window", () => {
    expect(isFreshPlatformFinanceMfa(fresh, policy, now)).toBe(true);
    expect(isFreshPlatformFinanceMfa({ ...fresh, acr: "loa1" }, policy, now)).toBe(false);
    expect(isFreshPlatformFinanceMfa({ ...fresh, amr: ["pwd"] }, policy, now)).toBe(false);
    expect(isFreshPlatformFinanceMfa({ ...fresh, authTime: fresh.authTime - 301 }, policy, now)).toBe(false);
    expect(isFreshPlatformFinanceMfa({ ...fresh, authTime: Math.floor(now.getTime() / 1000) + 1 }, policy, now)).toBe(false);
    expect(isFreshPlatformFinanceMfa(undefined, policy, now)).toBe(false);
    expect(isFreshPlatformFinanceMfa(fresh, undefined, now)).toBe(false);
  });
  it("rejects invalid policy configuration", () => {
    expect(() => validatePlatformFinanceMfaPolicy(policy)).not.toThrow();
    expect(() => validatePlatformFinanceMfaPolicy({ ...policy, requiredAcr: " " })).toThrow();
    expect(() => validatePlatformFinanceMfaPolicy({ ...policy, requiredAmr: "otp;admin" })).toThrow();
    expect(() => validatePlatformFinanceMfaPolicy({ ...policy, maxAgeSeconds: 0 })).toThrow();
  });
});
