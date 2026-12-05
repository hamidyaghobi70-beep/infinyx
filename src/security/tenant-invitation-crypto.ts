import {
  createHmac,
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual
} from "node:crypto";
import { domainToASCII } from "node:url";

const KEY_BYTES = 32;
const TOKEN_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_ENVELOPE_PLAINTEXT_BYTES = 4096;
const EMAIL_LOCAL_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^`{|}~-]{1,64}$/u;
const PHONE_PATTERN = /^\+[1-9][0-9]{7,14}$/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export class TenantInvitationCryptoError extends Error {
  constructor() {
    super("Tenant invitation cryptographic operation failed.");
    this.name = "TenantInvitationCryptoError";
  }
}

export type InvitationIdentityType = "email" | "phone";

export interface VersionedInvitationKeyring {
  readonly activeVersion: number;
  readonly keys: ReadonlyMap<number, Buffer>;
}

export interface InvitationToken {
  readonly token: string;
  readonly tokenHash: Buffer;
  readonly keyVersion: number;
}

export interface InvitationOutboxEnvelope {
  readonly keyVersion: number;
  readonly nonce: Buffer;
  readonly ciphertext: Buffer;
  readonly authTag: Buffer;
}

function readKey(keyring: VersionedInvitationKeyring, version: number): Buffer {
  if (!keyring || !(keyring.keys instanceof Map) ||
      !Number.isSafeInteger(version) || version < 1) {
    throw new TenantInvitationCryptoError();
  }
  const key = keyring.keys.get(version);
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new TenantInvitationCryptoError();
  }
  return key;
}

function validateKeyring(keyring: VersionedInvitationKeyring): Buffer {
  if (!keyring || !Number.isSafeInteger(keyring.activeVersion) ||
      keyring.activeVersion < 1) throw new TenantInvitationCryptoError();
  return readKey(keyring, keyring.activeVersion);
}

/**
 * Email local-part case is preserved; the DNS domain is IDNA-normalized and
 * lower-cased. Phone numbers must already be canonical E.164; guessing a
 * country code from locale is deliberately forbidden.
 */
export function normalizeInvitationIdentity(
  identityType: InvitationIdentityType,
  value: string
): string {
  if (typeof value !== "string" || value.length > 512) {
    throw new TenantInvitationCryptoError();
  }
  const normalized = value.normalize("NFC").trim();
  if (identityType === "phone") {
    if (!PHONE_PATTERN.test(normalized)) throw new TenantInvitationCryptoError();
    return normalized;
  }
  if (identityType !== "email") throw new TenantInvitationCryptoError();
  const separator = normalized.lastIndexOf("@");
  if (separator < 1 || separator !== normalized.indexOf("@")) {
    throw new TenantInvitationCryptoError();
  }
  const local = normalized.slice(0, separator);
  const domain = normalized.slice(separator + 1);
  if (!EMAIL_LOCAL_PATTERN.test(local) || local.startsWith(".") ||
      local.endsWith(".") || local.includes("..") || domain.length > 253 ||
      domain.length < 3 || domain.startsWith(".") || domain.endsWith(".")) {
    throw new TenantInvitationCryptoError();
  }
  const asciiDomain = domainToASCII(domain).toLowerCase();
  if (!asciiDomain || asciiDomain.length > 253 ||
      !asciiDomain.split(".").every(label =>
        label.length >= 1 && label.length <= 63 &&
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label))) {
    throw new TenantInvitationCryptoError();
  }
  return `${local}@${asciiDomain}`;
}

export function createInvitationToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function hashInvitationToken(token: string): Buffer {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(token)) {
    throw new TenantInvitationCryptoError();
  }
  let raw: Buffer;
  try { raw = Buffer.from(token, "base64url"); }
  catch { throw new TenantInvitationCryptoError(); }
  if (raw.length !== TOKEN_BYTES || raw.toString("base64url") !== token) {
    throw new TenantInvitationCryptoError();
  }
  return createHash("sha256").update(raw).digest();
}

export function createVersionedInvitationToken(): InvitationToken {
  const token = createInvitationToken();
  return Object.freeze({
    token,
    tokenHash: hashInvitationToken(token),
    // Version 1 identifies the SHA-256 token-digest format, not a secret key.
    keyVersion: 1
  });
}

/** HMAC fingerprints are keyed, versioned and domain-separated from tokens. */
export function fingerprintInvitationIdentity(
  identityType: InvitationIdentityType,
  value: string,
  keyring: VersionedInvitationKeyring
): { readonly fingerprint: Buffer; readonly keyVersion: number } {
  const key = validateKeyring(keyring);
  const normalized = normalizeInvitationIdentity(identityType, value);
  const fingerprint = createHmac("sha256", key)
    .update("infinyx:tenant-invitation-identity:v1\0", "utf8")
    .update(identityType, "utf8")
    .update("\0", "utf8")
    .update(normalized, "utf8")
    .digest();
  return Object.freeze({ fingerprint, keyVersion: keyring.activeVersion });
}

export function verifyInvitationIdentityFingerprint(
  identityType: InvitationIdentityType,
  value: string,
  expectedFingerprint: Buffer,
  keyVersion: number,
  keyring: VersionedInvitationKeyring
): boolean {
  if (!Buffer.isBuffer(expectedFingerprint) || expectedFingerprint.length !== 32) {
    throw new TenantInvitationCryptoError();
  }
  const key = readKey(keyring, keyVersion);
  const normalized = normalizeInvitationIdentity(identityType, value);
  const actual = createHmac("sha256", key)
    .update("infinyx:tenant-invitation-identity:v1\0", "utf8")
    .update(identityType, "utf8")
    .update("\0", "utf8")
    .update(normalized, "utf8")
    .digest();
  return timingSafeEqual(actual, expectedFingerprint);
}

/**
 * AES-256-GCM envelope for the existing delivery outbox. AAD binds ciphertext
 * to both tenant and invitation so envelopes cannot be transplanted.
 */
export function encryptInvitationOutboxPayload(
  plaintext: Buffer,
  tenantId: string,
  invitationId: string,
  keyring: VersionedInvitationKeyring
): InvitationOutboxEnvelope {
  const key = validateKeyring(keyring);
  if (!Buffer.isBuffer(plaintext) || plaintext.length < 1 ||
      plaintext.length > MAX_ENVELOPE_PLAINTEXT_BYTES ||
      typeof tenantId !== "string" || tenantId.length < 1 || tenantId.length > 256 ||\n      /[\\u0000-\\u001f\\u007f-\\u009f]/u.test(tenantId) ||\n      /[\\u0000-\\u001f\\u007f-\\u009f]/u.test(tenantId) ||
      typeof invitationId !== "string" || !UUID_PATTERN.test(invitationId)) {
    throw new TenantInvitationCryptoError();
  }
  try {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(
      `infinyx:tenant-invitation-outbox:v1\0${tenantId}\0${invitationId.toLowerCase()}`,
      "utf8"
    ));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Object.freeze({
      keyVersion: keyring.activeVersion,
      nonce,
      ciphertext,
      authTag: cipher.getAuthTag()
    });
  } catch {
    throw new TenantInvitationCryptoError();
  }
}

export function decryptInvitationOutboxPayload(
  envelope: InvitationOutboxEnvelope,
  tenantId: string,
  invitationId: string,
  keyring: VersionedInvitationKeyring
): Buffer {
  if (!envelope || !Number.isSafeInteger(envelope.keyVersion) ||
      !Buffer.isBuffer(envelope.nonce) || envelope.nonce.length !== NONCE_BYTES ||
      !Buffer.isBuffer(envelope.authTag) || envelope.authTag.length !== TAG_BYTES ||
      !Buffer.isBuffer(envelope.ciphertext) ||
      envelope.ciphertext.length < 1 ||
      envelope.ciphertext.length > MAX_ENVELOPE_PLAINTEXT_BYTES ||
      typeof tenantId !== "string" || tenantId.length < 1 || tenantId.length > 256 ||\n      /[\\u0000-\\u001f\\u007f-\\u009f]/u.test(tenantId) ||
      typeof invitationId !== "string" || !UUID_PATTERN.test(invitationId)) {
    throw new TenantInvitationCryptoError();
  }
  const key = readKey(keyring, envelope.keyVersion);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, envelope.nonce);
    decipher.setAAD(Buffer.from(
      `infinyx:tenant-invitation-outbox:v1\0${tenantId}\0${invitationId.toLowerCase()}`,
      "utf8"
    ));
    decipher.setAuthTag(envelope.authTag);
    return Buffer.concat([
      decipher.update(envelope.ciphertext),
      decipher.final()
    ]);
  } catch {
    throw new TenantInvitationCryptoError();
  }
}
