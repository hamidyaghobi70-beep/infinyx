import {
  createHmac,
  randomInt,
  randomUUID,
  timingSafeEqual
} from "node:crypto";

export const RINOVYX_PHONE_OTP_TTL_MS = 5 * 60 * 1000;
const OTP_DIGITS = 6;
const E164_PATTERN = /^\+[1-9][0-9]{7,14}$/u;
const OTP_PATTERN = /^[0-9]{6}$/u;

export type RinovyxPhoneOtpPurpose = "seller_deposit_terms";

export interface RinovyxPhoneOtpChallenge {
  readonly eventId: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly phoneE164: string;
  readonly phoneFingerprint: string;
  readonly purpose: RinovyxPhoneOtpPurpose;
  readonly codeDigest: Buffer;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export interface GeneratedRinovyxPhoneOtp {
  readonly challenge: RinovyxPhoneOtpChallenge;
  /** Transient delivery material. Never persist or log this value. */
  readonly code: string;
}

export interface RinovyxPhoneOtpSecrets {
  /** Dedicated random secret; do not reuse session, rate-limit or encryption keys. */
  readonly challengeHmacKey: Buffer;
  /** Separate key used to create non-reversible phone fingerprints. */
  readonly phoneFingerprintHmacKey: Buffer;
}

export interface RinovyxSmsProvider {
  sendVerificationCode(input: {
    readonly destinationE164: string;
    readonly code: string;
    readonly idempotencyKey: string;
  }): Promise<{
    readonly status: "accepted" | "rejected" | "unknown";
    readonly providerMessageRef?: string;
  }>;
}

export class RinovyxPhoneOtpConfigurationError extends Error {
  constructor() {
    super("RINOVYX phone OTP configuration is invalid.");
    this.name = "RinovyxPhoneOtpConfigurationError";
  }
}

export function normalizeRinovyxE164PhoneNumber(value: string): string {
  if (typeof value !== "string") throw new TypeError("Invalid phone number.");
  const normalized = value.trim();
  if (!E164_PATTERN.test(normalized)) throw new TypeError("Phone number must be canonical E.164.");
  return normalized;
}

export function createRinovyxPhoneOtpChallenge(input: {
  readonly tenantId: string;
  readonly userId: string;
  readonly phoneE164: string;
  readonly secrets: RinovyxPhoneOtpSecrets;
  readonly now?: Date;
}): GeneratedRinovyxPhoneOtp {
  assertSecret(input.secrets.challengeHmacKey);
  assertSecret(input.secrets.phoneFingerprintHmacKey);
  if (!isOpaqueId(input.tenantId) || !isOpaqueId(input.userId)) {
    throw new TypeError("Invalid phone OTP subject.");
  }

  const phoneE164 = normalizeRinovyxE164PhoneNumber(input.phoneE164);
  const createdAt = input.now ? new Date(input.now.getTime()) : new Date();
  if (!Number.isFinite(createdAt.getTime())) throw new TypeError("Invalid challenge creation time.");

  const eventId = randomUUID();
  const code = randomInt(0, 10 ** OTP_DIGITS).toString().padStart(OTP_DIGITS, "0");
  const expiresAt = new Date(createdAt.getTime() + RINOVYX_PHONE_OTP_TTL_MS);
  const purpose: RinovyxPhoneOtpPurpose = "seller_deposit_terms";
  const phoneFingerprint = createPhoneFingerprint(phoneE164, input.secrets.phoneFingerprintHmacKey);
  const codeDigest = digestCode({
    code,
    eventId,
    tenantId: input.tenantId,
    userId: input.userId,
    phoneE164,
    purpose,
    secret: input.secrets.challengeHmacKey
  });

  return {
    code,
    challenge: {
      eventId,
      tenantId: input.tenantId,
      userId: input.userId,
      phoneE164,
      phoneFingerprint,
      purpose,
      codeDigest,
      createdAt,
      expiresAt
    }
  };
}

export interface RinovyxPhoneOtpVerificationProof {
  readonly phoneFingerprint: string;
  readonly candidateDigest: Buffer;
}

/** Builds a keyed proof for the database verifier without reading the stored OTP digest. */
export function createRinovyxPhoneOtpVerificationProof(input: {
  readonly code: string;
  readonly eventId: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly phoneE164: string;
  readonly secrets: RinovyxPhoneOtpSecrets;
}): RinovyxPhoneOtpVerificationProof | null {
  assertSecret(input.secrets.challengeHmacKey);
  assertSecret(input.secrets.phoneFingerprintHmacKey);
  if (typeof input.code !== "string" || !OTP_PATTERN.test(input.code) ||
      !isOpaqueId(input.eventId) || !isOpaqueId(input.tenantId) || !isOpaqueId(input.userId)) return null;
  let phoneE164: string;
  try { phoneE164 = normalizeRinovyxE164PhoneNumber(input.phoneE164); }
  catch { return null; }
  return Object.freeze({
    phoneFingerprint: createPhoneFingerprint(phoneE164, input.secrets.phoneFingerprintHmacKey),
    candidateDigest: digestCode({
      code: input.code,
      eventId: input.eventId,
      tenantId: input.tenantId,
      userId: input.userId,
      phoneE164,
      purpose: "seller_deposit_terms",
      secret: input.secrets.challengeHmacKey
    })
  });
}

export function verifyRinovyxPhoneOtpCode(input: {
  readonly code: string;
  readonly challenge: RinovyxPhoneOtpChallenge;
  readonly secrets: RinovyxPhoneOtpSecrets;
  readonly now?: Date;
}): boolean {
  assertSecret(input.secrets.challengeHmacKey);
  assertSecret(input.secrets.phoneFingerprintHmacKey);
  if (typeof input.code !== "string" || !OTP_PATTERN.test(input.code)) return false;

  const now = input.now ? input.now.getTime() : Date.now();
  const createdAt = input.challenge.createdAt instanceof Date ? input.challenge.createdAt.getTime() : NaN;
  const expiresAt = input.challenge.expiresAt instanceof Date ? input.challenge.expiresAt.getTime() : NaN;
  if (!Number.isFinite(now) || !Number.isFinite(createdAt) || !Number.isFinite(expiresAt) ||
      now < createdAt || now >= expiresAt ||
      expiresAt <= createdAt || expiresAt - createdAt > RINOVYX_PHONE_OTP_TTL_MS) return false;
  if (input.challenge.purpose !== "seller_deposit_terms" ||
      !isOpaqueId(input.challenge.eventId) ||
      !isOpaqueId(input.challenge.tenantId) ||
      !isOpaqueId(input.challenge.userId) ||
      !E164_PATTERN.test(input.challenge.phoneE164) ||
      !/^[a-f0-9]{64}$/u.test(input.challenge.phoneFingerprint) ||
      !Buffer.isBuffer(input.challenge.codeDigest) ||
      input.challenge.codeDigest.length !== 32) {
    return false;
  }

  const expectedPhoneFingerprint = createHmac("sha256", input.secrets.phoneFingerprintHmacKey)
    .update(input.challenge.phoneE164, "utf8")
    .digest();
  const actualPhoneFingerprint = Buffer.from(input.challenge.phoneFingerprint, "hex");
  if (actualPhoneFingerprint.length !== expectedPhoneFingerprint.length ||
      !timingSafeEqual(expectedPhoneFingerprint, actualPhoneFingerprint)) return false;

  const expected = digestCode({
    code: input.code,
    eventId: input.challenge.eventId,
    tenantId: input.challenge.tenantId,
    userId: input.challenge.userId,
    phoneE164: input.challenge.phoneE164,
    purpose: input.challenge.purpose,
    secret: input.secrets.challengeHmacKey
  });
  return timingSafeEqual(expected, input.challenge.codeDigest);
}

function createPhoneFingerprint(phoneE164: string, secret: Buffer): string {
  return createHmac("sha256", secret).update(phoneE164, "utf8").digest("hex");
}

function digestCode(input: {
  readonly code: string;
  readonly eventId: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly phoneE164: string;
  readonly purpose: RinovyxPhoneOtpPurpose;
  readonly secret: Buffer;
}): Buffer {
  const payload = [
    input.eventId,
    input.tenantId,
    input.userId,
    input.phoneE164,
    input.purpose,
    input.code
  ].join("\0");
  return createHmac("sha256", input.secret).update(payload, "utf8").digest();
}

function assertSecret(secret: Buffer): void {
  if (!Buffer.isBuffer(secret) || secret.length < 32) {
    throw new RinovyxPhoneOtpConfigurationError();
  }
}

function isOpaqueId(value: string): boolean {
  return typeof value === "string" && value.length >= 8 && value.length <= 128 &&
    /^[A-Za-z0-9._:-]+$/u.test(value);
}
