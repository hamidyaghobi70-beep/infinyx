import { describe, expect, it } from "vitest";
import {
  decryptMetaAccessToken,
  encryptMetaAccessToken,
  MetaTokenCryptoError
} from "../../src/security/meta-token-crypto.js";

const keyA = Buffer.alloc(32, 0x31);
const keyB = Buffer.alloc(32, 0x52);
const keyring = { activeVersion: 2, keys: new Map([[1, keyA], [2, keyB]]) };

describe("Meta provider token encryption", () => {
  it("encrypts and decrypts with tenant, provider and account binding", () => {
    const envelope = encryptMetaAccessToken(
      "test-access-token", "instagram_login", "tenant-a", "account-123", keyring
    );
    expect(envelope.keyVersion).toBe(2);
    expect(decryptMetaAccessToken(
      envelope, "instagram_login", "tenant-a", "account-123", keyring
    )).toBe("test-access-token");
    expect(() => decryptMetaAccessToken(
      envelope, "instagram_login", "tenant-b", "account-123", keyring
    )).toThrow(MetaTokenCryptoError);
    expect(() => decryptMetaAccessToken(
      envelope, "messenger_api", "tenant-a", "account-123", keyring
    )).toThrow(MetaTokenCryptoError);
    expect(() => decryptMetaAccessToken(
      envelope, "instagram_login", "tenant-a", "account-456", keyring
    )).toThrow(MetaTokenCryptoError);
  });

  it("uses a fresh nonce and detects ciphertext or tag tampering", () => {
    const first = encryptMetaAccessToken(
      "test-access-token", "messenger_api", "tenant-a", "page-1", keyring
    );
    const second = encryptMetaAccessToken(
      "test-access-token", "messenger_api", "tenant-a", "page-1", keyring
    );
    expect(first.nonce).not.toEqual(second.nonce);
    const tampered = { ...first, ciphertext: Buffer.from(first.ciphertext) };
    tampered.ciphertext[0] ^= 1;
    expect(() => decryptMetaAccessToken(
      tampered, "messenger_api", "tenant-a", "page-1", keyring
    )).toThrow(MetaTokenCryptoError);
  });

  it("supports key rotation while rejecting unknown versions and malformed context", () => {
    const old = encryptMetaAccessToken(
      "old-token", "instagram_login", "tenant-a", "account-123",
      { activeVersion: 1, keys: keyring.keys }
    );
    expect(decryptMetaAccessToken(
      old, "instagram_login", "tenant-a", "account-123", keyring
    )).toBe("old-token");
    expect(() => decryptMetaAccessToken(
      { ...old, keyVersion: 99 }, "instagram_login", "tenant-a", "account-123", keyring
    )).toThrow(MetaTokenCryptoError);
    expect(() => encryptMetaAccessToken(
      "token", "instagram_login", "tenant/a", "account-123", keyring
    )).toThrow(MetaTokenCryptoError);
    expect(() => encryptMetaAccessToken(
      "", "instagram_login", "tenant-a", "account-123", keyring
    )).toThrow(MetaTokenCryptoError);
  });
});
