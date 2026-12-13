import { describe, expect, it } from "vitest";
import {
  createVersionedInvitationToken,
  decryptInvitationOutboxPayload,
  encryptInvitationOutboxPayload,
  fingerprintInvitationIdentity,
  hashInvitationToken,
  normalizeInvitationIdentity,
  TenantInvitationCryptoError,
  verifyInvitationIdentityFingerprint
} from "../../src/security/tenant-invitation-crypto.js";

const keyA = Buffer.alloc(32, 0x31);
const keyB = Buffer.alloc(32, 0x52);
const keyring = {
  activeVersion: 2,
  keys: new Map([[1, keyA], [2, keyB]])
};
const invitationId = "3b12f1df-5232-4e3a-9b5b-1a2b3c4d5e6f";

describe("tenant invitation cryptographic primitives", () => {
  it("normalizes email domains without changing the local-part and requires E.164 phones", () => {
    expect(normalizeInvitationIdentity("email", " User@EXAMPLE.COM "))
      .toBe("User@example.com");
    expect(normalizeInvitationIdentity("email", "user@bücher.example"))
      .toBe("user@xn--bcher-kva.example");
    expect(normalizeInvitationIdentity("phone", "+14155552671"))
      .toBe("+14155552671");
    expect(() => normalizeInvitationIdentity("phone", "4155552671")).toThrow();
    expect(() => normalizeInvitationIdentity("email", "a..b@example.com")).toThrow();
  });

  it("creates opaque 256-bit tokens and exposes a 32-byte digest for persistence", () => {
    const invitation = createVersionedInvitationToken();
    expect(invitation.token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(invitation.tokenHash).toHaveLength(32);
    expect(invitation.keyVersion).toBe(1);
    expect(hashInvitationToken(invitation.token)).toEqual(invitation.tokenHash);
    expect(() => hashInvitationToken("not-a-token")).toThrow(TenantInvitationCryptoError);
  });

  it("fingerprints normalized identities with an explicit key version", () => {
    const fingerprint = fingerprintInvitationIdentity("email", "User@EXAMPLE.com", keyring);
    expect(fingerprint.keyVersion).toBe(2);
    expect(fingerprint.fingerprint).toHaveLength(32);
    expect(verifyInvitationIdentityFingerprint(
      "email", "User@example.com", fingerprint.fingerprint, 2, keyring
    )).toBe(true);
    expect(verifyInvitationIdentityFingerprint(
      "email", "user@example.com", fingerprint.fingerprint, 2, keyring
    )).toBe(false);
    expect(verifyInvitationIdentityFingerprint(
      "email", "User@example.com", fingerprint.fingerprint, 1, keyring
    )).toBe(false);
  });

  it("encrypts outbox payloads with tenant and invitation authenticated context", () => {
    const plaintext = Buffer.from("opaque delivery payload", "utf8");
    const envelope = encryptInvitationOutboxPayload(
      plaintext, "tenant-a", invitationId, keyring
    );
    expect(envelope.keyVersion).toBe(2);
    expect(decryptInvitationOutboxPayload(
      envelope, "tenant-a", invitationId, keyring
    )).toEqual(plaintext);
    expect(() => decryptInvitationOutboxPayload(
      envelope, "tenant-b", invitationId, keyring
    )).toThrow(TenantInvitationCryptoError);
    expect(() => decryptInvitationOutboxPayload(
      envelope, "tenant-a", "4b12f1df-5232-4e3a-9b5b-1a2b3c4d5e6f", keyring
    )).toThrow(TenantInvitationCryptoError);
    const tampered = { ...envelope, ciphertext: Buffer.from(envelope.ciphertext) };
    tampered.ciphertext[0] ^= 1;
    expect(() => decryptInvitationOutboxPayload(
      tampered, "tenant-a", invitationId, keyring
    )).toThrow(TenantInvitationCryptoError);
  });

  it("fails closed when a key version is unavailable or malformed", () => {
    const fingerprint = fingerprintInvitationIdentity("phone", "+14155552671", keyring);
    expect(() => verifyInvitationIdentityFingerprint(
      "phone", "+14155552671", fingerprint.fingerprint, 99, keyring
    )).toThrow(TenantInvitationCryptoError);
    expect(() => fingerprintInvitationIdentity("email", "bad", keyring))
      .toThrow(TenantInvitationCryptoError);
  });
});
