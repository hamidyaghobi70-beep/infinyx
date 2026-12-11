import { describe, expect, it } from "vitest";
import {
  decryptMetaOAuthCodeVerifier,
  encryptMetaOAuthCodeVerifier
} from "../../src/security/meta-oauth-verifier-crypto.js";

describe("Meta OAuth PKCE verifier encryption", () => {
  const key = Buffer.alloc(32, 7);

  it("round-trips a verifier using an authenticated envelope", () => {
    const verifier = "a-secure-pkce-verifier-value";
    const encrypted = encryptMetaOAuthCodeVerifier(verifier, key);

    expect(encrypted).not.toContain(Buffer.from(verifier));
    expect(decryptMetaOAuthCodeVerifier(encrypted, key)).toBe(verifier);
  });

  it("uses a fresh nonce for each encryption", () => {
    const first = encryptMetaOAuthCodeVerifier("same-verifier", key);
    const second = encryptMetaOAuthCodeVerifier("same-verifier", key);

    expect(first.equals(second)).toBe(false);
    expect(decryptMetaOAuthCodeVerifier(first, key)).toBe("same-verifier");
    expect(decryptMetaOAuthCodeVerifier(second, key)).toBe("same-verifier");
  });

  it("rejects modified ciphertext and authentication tags", () => {
    const encrypted = encryptMetaOAuthCodeVerifier("verifier", key);
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 1;

    expect(() => decryptMetaOAuthCodeVerifier(tampered, key)).toThrow();
  });

  it("rejects a different key", () => {
    const encrypted = encryptMetaOAuthCodeVerifier("verifier", key);

    expect(() => decryptMetaOAuthCodeVerifier(
      encrypted,
      Buffer.alloc(32, 8)
    )).toThrow();
  });

  it("rejects invalid keys, empty values and malformed envelopes", () => {
    expect(() => encryptMetaOAuthCodeVerifier("verifier", Buffer.alloc(16))).toThrow();
    expect(() => encryptMetaOAuthCodeVerifier("", key)).toThrow();
    expect(() => decryptMetaOAuthCodeVerifier(Buffer.from([1, 2, 3]), key)).toThrow();
  });
});
