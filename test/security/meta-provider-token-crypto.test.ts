import { describe, expect, it } from "vitest";
import {
  decryptMetaProviderAccessToken,
  encryptMetaProviderAccessToken
} from "../../src/security/meta-provider-token-crypto.js";

describe("Meta provider access-token encryption", () => {
  const key = Buffer.alloc(32, 19);

  it("round-trips a token in an authenticated envelope", () => {
    const token = "IGQVJ-example-short-lived-access-token";
    const encrypted = encryptMetaProviderAccessToken(token, key);
    expect(decryptMetaProviderAccessToken(encrypted, key)).toBe(token);
    expect(encrypted.includes(Buffer.from(token))).toBe(false);
  });

  it("uses a unique nonce for each encryption", () => {
    const first = encryptMetaProviderAccessToken("same-token", key);
    const second = encryptMetaProviderAccessToken("same-token", key);
    expect(first.equals(second)).toBe(false);
  });

  it("rejects tampering and incorrect keys", () => {
    const encrypted = encryptMetaProviderAccessToken("token", key);
    const changed = Buffer.from(encrypted);
    changed[changed.length - 1] ^= 1;
    expect(() => decryptMetaProviderAccessToken(changed, key)).toThrow();
    expect(() => decryptMetaProviderAccessToken(encrypted, Buffer.alloc(32, 20))).toThrow();
  });

  it("rejects malformed values and keys", () => {
    expect(() => encryptMetaProviderAccessToken("", key)).toThrow();
    expect(() => encryptMetaProviderAccessToken("token", Buffer.alloc(16))).toThrow();
    expect(() => decryptMetaProviderAccessToken(Buffer.from([1, 2]), key)).toThrow();
  });
});
