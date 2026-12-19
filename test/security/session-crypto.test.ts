import { describe, expect, it } from "vitest";
import {
  decryptOidcLoginPayload,
  encryptOidcLoginPayload,
  decryptSessionTokenBundle,
  encryptSessionTokenBundle,
  decryptIdentitySecurityTransactionPayload,
  encryptIdentitySecurityTransactionPayload,
  createOpaqueSessionId
} from "../../src/web/session-crypto.js";

const key = Buffer.alloc(32, 11);

describe("OIDC login transaction encryption", () => {
  it("round-trips the PKCE verifier and nonce", () => {
    const payload = {
      codeVerifier: createOpaqueSessionId(),
      nonce: createOpaqueSessionId()
    };
    expect(decryptOidcLoginPayload(encryptOidcLoginPayload(payload, key), key)).toEqual(payload);
    const stepUpPayload = {
      ...payload,
      stepUp: true,
      stepUpSessionId: createOpaqueSessionId(),
      stepUpUserId: "123e4567-e89b-42d3-a456-426614174000",
      stepUpIssuer: "https://identity.example.test",
      stepUpSubject: "oidc-subject-123"
    };
    expect(decryptOidcLoginPayload(encryptOidcLoginPayload(stepUpPayload, key), key)).toEqual(stepUpPayload);
  });

  it("round-trips a buyer or seller registration role inside the encrypted login transaction", () => {
    for (const registrationRole of ["buyer", "seller"] as const) {
      const payload = {
        codeVerifier: createOpaqueSessionId(),
        nonce: createOpaqueSessionId(),
        registrationRole
      };
      expect(decryptOidcLoginPayload(encryptOidcLoginPayload(payload, key), key)).toEqual(payload);
    }
  });

  it("rejects tampered encrypted login transactions", () => {
    const encrypted = encryptOidcLoginPayload({
      codeVerifier: createOpaqueSessionId(),
      nonce: createOpaqueSessionId()
    }, key);
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 1;
    expect(() => decryptOidcLoginPayload(tampered, key)).toThrow();
  });

  it("rejects invalid verifier and nonce inputs", () => {
    expect(() => encryptOidcLoginPayload({
      codeVerifier: "too-short",
      nonce: createOpaqueSessionId()
    }, key)).toThrow();
    expect(() => encryptOidcLoginPayload({
      codeVerifier: createOpaqueSessionId(),
      nonce: "invalid"
    }, key)).toThrow();
  });
});


describe("encrypted web-session MFA assurance", () => {
  it("round-trips OIDC MFA assurance inside the authenticated encrypted session bundle", () => {
    const bundle = {
      accessToken: "access-token",
      accessTokenExpiresAt: Date.now() + 60_000,
      mfaAssurance: {
        authTime: Math.floor(Date.now() / 1000),
        acr: "urn:rinovyx:loa:2",
        amr: ["pwd", "otp"]
      }
    };
    expect(decryptSessionTokenBundle(encryptSessionTokenBundle(bundle, key), key))
      .toMatchObject({ mfaAssurance: bundle.mfaAssurance });
  });

  it("rejects malformed MFA assurance before encrypting a session bundle", () => {
    expect(() => encryptSessionTokenBundle({
      accessToken: "access-token",
      accessTokenExpiresAt: Date.now() + 60_000,
      mfaAssurance: { authTime: -1, acr: "loa2", amr: ["otp"] }
    } as never, key)).toThrow();
  });
});

describe("identity security transaction encryption", () => {
  it("round-trips the callback payload using a separate authenticated encryption domain", () => {
    const payload = {
      codeVerifier: createOpaqueSessionId(),
      nonce: createOpaqueSessionId()
    };
    const encrypted = encryptIdentitySecurityTransactionPayload(payload, key);
    expect(decryptIdentitySecurityTransactionPayload(encrypted, key)).toEqual(payload);
    expect(() => decryptOidcLoginPayload(encrypted, key)).toThrow();
  });

  it("rejects tampered or invalid identity security transaction payloads", () => {
    const encrypted = encryptIdentitySecurityTransactionPayload({
      codeVerifier: createOpaqueSessionId(),
      nonce: createOpaqueSessionId()
    }, key);
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 1;
    expect(() => decryptIdentitySecurityTransactionPayload(tampered, key)).toThrow();
    expect(() => encryptIdentitySecurityTransactionPayload({
      codeVerifier: "invalid",
      nonce: createOpaqueSessionId()
    }, key)).toThrow();
  });
});
