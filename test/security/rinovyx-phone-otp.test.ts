import {describe,expect,it} from "vitest";
import {
  createRinovyxPhoneOtpChallenge,
  normalizeRinovyxE164PhoneNumber,
  RINOVYX_PHONE_OTP_TTL_MS,
  verifyRinovyxPhoneOtpCode
} from "../../src/core/rinovyx-phone-otp.js";

const secrets = {
  challengeHmacKey: Buffer.alloc(32, 0x31),
  phoneFingerprintHmacKey: Buffer.alloc(32, 0x72)
};
const now = new Date("2026-12-23T00:00:00.000Z");

describe("RINOVYX provider-neutral phone OTP primitives",()=>{
  it("accepts only canonical E.164 destinations without assuming a country",()=>{
    expect(normalizeRinovyxE164PhoneNumber("+989121234567")).toBe("+989121234567");
    expect(normalizeRinovyxE164PhoneNumber("+4915112345678")).toBe("+4915112345678");
    expect(()=>normalizeRinovyxE164PhoneNumber("09121234567")).toThrow();
    expect(()=>normalizeRinovyxE164PhoneNumber("00498912345678")).toThrow();
  });

  it("generates a six-digit code and a five-minute, subject-bound challenge",()=>{
    const generated=createRinovyxPhoneOtpChallenge({
      tenantId:"tenant-otp-001",
      userId:"user-otp-001",
      phoneE164:"+989121234567",
      secrets,
      now
    });
    expect(generated.code).toMatch(/^[0-9]{6}$/u);
    expect(generated.challenge.expiresAt.getTime()-generated.challenge.createdAt.getTime())
      .toBe(RINOVYX_PHONE_OTP_TTL_MS);
    expect(generated.challenge.codeDigest).toBeInstanceOf(Buffer);
    expect(generated.challenge.codeDigest).toHaveLength(32);
    expect(generated.challenge.phoneFingerprint).toMatch(/^[a-f0-9]{64}$/u);
    expect(generated.challenge.phoneE164).toBe("+989121234567");
  });

  it("verifies the correct code and rejects incorrect or expired codes",()=>{
    const generated=createRinovyxPhoneOtpChallenge({
      tenantId:"tenant-otp-002",
      userId:"user-otp-002",
      phoneE164:"+4915112345678",
      secrets,
      now
    });
    expect(verifyRinovyxPhoneOtpCode({
      code:generated.code,
      challenge:generated.challenge,
      secrets,
      now:new Date(now.getTime()+1)
    })).toBe(true);
    expect(verifyRinovyxPhoneOtpCode({
      code:"000000",
      challenge:generated.challenge,
      secrets,
      now:new Date(now.getTime()+1)
    })).toBe(false);
    expect(verifyRinovyxPhoneOtpCode({
      code:generated.code,
      challenge:generated.challenge,
      secrets,
      now:new Date(generated.challenge.expiresAt.getTime())
    })).toBe(false);
  });

  it("binds the digest to the tenant, user, destination and purpose",()=>{
    const generated=createRinovyxPhoneOtpChallenge({
      tenantId:"tenant-otp-003",
      userId:"user-otp-003",
      phoneE164:"+989121234567",
      secrets,
      now
    });
    expect(verifyRinovyxPhoneOtpCode({
      code:generated.code,
      challenge:{...generated.challenge,tenantId:"tenant-otp-999"},
      secrets,
      now
    })).toBe(false);
    expect(verifyRinovyxPhoneOtpCode({
      code:generated.code,
      challenge:{...generated.challenge,userId:"user-otp-999"},
      secrets,
      now
    })).toBe(false);
    expect(verifyRinovyxPhoneOtpCode({
      code:generated.code,
      challenge:{...generated.challenge,phoneE164:"+4915112345678"},
      secrets,
      now
    })).toBe(false);
  });

  it("rejects malformed codes and weak secrets",()=>{
    const generated=createRinovyxPhoneOtpChallenge({
      tenantId:"tenant-otp-004",
      userId:"user-otp-004",
      phoneE164:"+989121234567",
      secrets,
      now
    });
    expect(verifyRinovyxPhoneOtpCode({
      code:"12-3456",
      challenge:generated.challenge,
      secrets,
      now
    })).toBe(false);
    expect(()=>createRinovyxPhoneOtpChallenge({
      tenantId:"tenant-otp-005",
      userId:"user-otp-005",
      phoneE164:"+989121234567",
      secrets:{...secrets,challengeHmacKey:Buffer.alloc(16)},
      now
    })).toThrow();
  });
});
