import { describe, expect, it } from "vitest";
import {
  createRinovyxPhoneOtpChallenge,
  createRinovyxPhoneOtpVerificationProof,
  normalizeRinovyxE164PhoneNumber,
  RinovyxPhoneOtpConfigurationError,
  RINOVYX_PHONE_OTP_TTL_MS,
  verifyRinovyxPhoneOtpCode,
  type RinovyxPhoneOtpSecrets
} from "../../src/core/rinovyx-phone-otp.js";

const secrets: RinovyxPhoneOtpSecrets = {
  challengeHmacKey: Buffer.alloc(32, 0x31),
  phoneFingerprintHmacKey: Buffer.alloc(32, 0x72)
};
const createdAt = new Date("2026-12-23T00:00:00.000Z");
const subject = {
  tenantId: "tenant-otp-test",
  userId: "seller-otp-test",
  phoneE164: "+989121234567",
  secrets,
  now: createdAt
};

describe("RINOVYX seller phone OTP core", () => {
  it("requires canonical E.164 and does not infer a country code", () => {
    expect(normalizeRinovyxE164PhoneNumber("+989121234567")).toBe("+989121234567");
    expect(normalizeRinovyxE164PhoneNumber(" +989121234567 ")).toBe("+989121234567");
    for (const value of ["09121234567", "989121234567", "+1", "+0123456789", "+49 151 12345678"]) {
      expect(() => normalizeRinovyxE164PhoneNumber(value)).toThrow(TypeError);
    }
  });

  it("generates a cryptographically shaped six-digit code and a five-minute challenge", () => {
    const generated = createRinovyxPhoneOtpChallenge(subject);
    expect(generated.code).toMatch(/^[0-9]{6}$/u);
    expect(generated.challenge.eventId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(generated.challenge.expiresAt.getTime() - generated.challenge.createdAt.getTime())
      .toBe(RINOVYX_PHONE_OTP_TTL_MS);
    expect(generated.challenge.phoneE164).toBe(subject.phoneE164);
    expect(generated.challenge.purpose).toBe("seller_deposit_terms");
    expect(generated.challenge.codeDigest).toBeInstanceOf(Buffer);
    expect(generated.challenge.codeDigest).toHaveLength(32);
    expect(generated.challenge.codeDigest.toString("utf8")).not.toContain(generated.code);
  });

  it("verifies the correct code only before expiry", () => {
    const generated = createRinovyxPhoneOtpChallenge(subject);
    expect(verifyRinovyxPhoneOtpCode({
      code: generated.code,
      challenge: generated.challenge,
      secrets,
      now: new Date(createdAt.getTime() + RINOVYX_PHONE_OTP_TTL_MS - 1)
    })).toBe(true);
    expect(verifyRinovyxPhoneOtpCode({
      code: generated.code,
      challenge: generated.challenge,
      secrets,
      now: new Date(createdAt.getTime() + RINOVYX_PHONE_OTP_TTL_MS)
    })).toBe(false);
  });

  it("rejects malformed and incorrect codes without throwing", () => {
    const generated = createRinovyxPhoneOtpChallenge(subject);
    for (const code of ["", "12345", "1234567", "12a456", "１２３４５６"]) {
      expect(verifyRinovyxPhoneOtpCode({ code, challenge: generated.challenge, secrets, now: createdAt })).toBe(false);
    }
    const wrongCode = generated.code === "000000" ? "000001" : "000000";
    expect(verifyRinovyxPhoneOtpCode({
      code: wrongCode,
      challenge: generated.challenge,
      secrets,
      now: createdAt
    })).toBe(false);
  });

  it("binds the digest to the seller, tenant, phone and dedicated HMAC secret", () => {
    const generated = createRinovyxPhoneOtpChallenge(subject);
    const otherSecrets = {
      challengeHmacKey: Buffer.alloc(32, 0x32),
      phoneFingerprintHmacKey: secrets.phoneFingerprintHmacKey
    };
    expect(verifyRinovyxPhoneOtpCode({
      code: generated.code, challenge: generated.challenge, secrets: otherSecrets, now: createdAt
    })).toBe(false);

    const alteredPhone = { ...generated.challenge, phoneE164: "+989121234568" };
    expect(verifyRinovyxPhoneOtpCode({
      code: generated.code, challenge: alteredPhone, secrets, now: createdAt
    })).toBe(false);
    const otherPhone = createRinovyxPhoneOtpChallenge({ ...subject, phoneE164: "+989121234568" });
    expect(otherPhone.challenge.phoneFingerprint).not.toBe(generated.challenge.phoneFingerprint);
  });

  it("creates a keyed verification proof without exposing the stored challenge digest", () => {
    const generated = createRinovyxPhoneOtpChallenge(subject);
    const proof = createRinovyxPhoneOtpVerificationProof({
      code: generated.code,
      eventId: generated.challenge.eventId,
      tenantId: generated.challenge.tenantId,
      userId: generated.challenge.userId,
      phoneE164: generated.challenge.phoneE164,
      secrets
    });
    expect(proof?.phoneFingerprint).toBe(generated.challenge.phoneFingerprint);
    expect(proof?.candidateDigest).toEqual(generated.challenge.codeDigest);
    expect(proof?.candidateDigest.toString("utf8")).not.toContain(generated.code);
    const wrongProof = createRinovyxPhoneOtpVerificationProof({
      code: generated.code === "000000" ? "000001" : "000000",
      eventId: generated.challenge.eventId,
      tenantId: generated.challenge.tenantId,
      userId: generated.challenge.userId,
      phoneE164: generated.challenge.phoneE164,
      secrets
    });
    expect(wrongProof?.candidateDigest).not.toEqual(generated.challenge.codeDigest);
    expect(createRinovyxPhoneOtpVerificationProof({
      code: generated.code,
      eventId: generated.challenge.eventId,
      tenantId: generated.challenge.tenantId,
      userId: generated.challenge.userId,
      phoneE164: "09121234567",
      secrets
    })).toBeNull();
  });

  it("uses a separate keyed phone fingerprint rather than a plain phone hash", () => {
    const generated = createRinovyxPhoneOtpChallenge(subject);
    expect(generated.challenge.phoneFingerprint).toMatch(/^[a-f0-9]{64}$/u);
    expect(generated.challenge.phoneFingerprint).not.toBe(generated.challenge.phoneE164);
  });

  it("rejects weak or reused-missing secrets and invalid subjects", () => {
    expect(() => createRinovyxPhoneOtpChallenge({
      ...subject,
      secrets: {
        challengeHmacKey: Buffer.alloc(16, 1),
        phoneFingerprintHmacKey: Buffer.alloc(32, 2)
      }
    })).toThrow(RinovyxPhoneOtpConfigurationError);
    expect(() => createRinovyxPhoneOtpChallenge({
      ...subject,
      tenantId: "x"
    })).toThrow(TypeError);
    expect(() => createRinovyxPhoneOtpChallenge({
      ...subject,
      userId: " "
    })).toThrow(TypeError);
  });

  it("rejects tampered phone fingerprints, future challenges and extended expiries", () => {
    const generated = createRinovyxPhoneOtpChallenge(subject);
    const tamperedFingerprint = {
      ...generated.challenge,
      phoneFingerprint: "a".repeat(64)
    };
    expect(verifyRinovyxPhoneOtpCode({
      code: generated.code, challenge: tamperedFingerprint, secrets, now: createdAt
    })).toBe(false);

    const futureChallenge = {
      ...generated.challenge,
      createdAt: new Date(createdAt.getTime() + 1_000)
    };
    expect(verifyRinovyxPhoneOtpCode({
      code: generated.code, challenge: futureChallenge, secrets, now: createdAt
    })).toBe(false);

    const extendedExpiry = {
      ...generated.challenge,
      expiresAt: new Date(createdAt.getTime() + RINOVYX_PHONE_OTP_TTL_MS + 1)
    };
    expect(verifyRinovyxPhoneOtpCode({
      code: generated.code, challenge: extendedExpiry, secrets, now: createdAt
    })).toBe(false);
  });

  it("rejects a malformed challenge payload", () => {
    const generated = createRinovyxPhoneOtpChallenge(subject);
    const malformed = {
      ...generated.challenge,
      phoneFingerprint: "not-a-fingerprint"
    };
    expect(verifyRinovyxPhoneOtpCode({
      code: generated.code,
      challenge: malformed,
      secrets,
      now: createdAt
    })).toBe(false);
  });
});
