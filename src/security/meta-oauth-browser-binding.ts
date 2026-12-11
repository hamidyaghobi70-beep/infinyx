import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = 1;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_PAYLOAD_BYTES = 2048;
const AAD = Buffer.from("rinovyx:meta-oauth:browser-binding:v1", "utf8");

export interface MetaOAuthBrowserBinding {
  readonly state: string;
  readonly tenantId: string;
  readonly initiatingUserId: string;
  readonly sessionBindingDigest: string;
  readonly expiresAt: number;
}

export class MetaOAuthBrowserBindingError extends Error {
  constructor() {
    super("Meta OAuth browser binding is invalid or expired.");
    this.name = "MetaOAuthBrowserBindingError";
  }
}

function validText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 &&
    value.length <= max && value.trim() === value &&
    !/[\\u0000-\\u001f\\u007f-\\u009f]/u.test(value);
}

function validate(value: unknown, now: Date): asserts value is MetaOAuthBrowserBinding {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MetaOAuthBrowserBindingError();
  }
  const item = value as Record<string, unknown>;
  if (!validText(item.state, 128) || !/^[A-Za-z0-9_-]{32,128}$/u.test(item.state) ||
      !validText(item.tenantId, 256) ||
      !validText(item.initiatingUserId, 256) ||
      typeof item.sessionBindingDigest !== "string" ||
      !/^[a-f0-9]{64}$/u.test(item.sessionBindingDigest) ||
      typeof item.expiresAt !== "number" || !Number.isSafeInteger(item.expiresAt) ||
      item.expiresAt <= Math.floor(now.getTime() / 1000) ||
      item.expiresAt > Math.floor(now.getTime() / 1000) + 10 * 60) {
    throw new MetaOAuthBrowserBindingError();
  }
}

export function sealMetaOAuthBrowserBinding(
  binding: MetaOAuthBrowserBinding,
  key: Buffer,
  now: Date = new Date()
): string {
  if (!Buffer.isBuffer(key) || key.length !== 32 ||
      !(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new MetaOAuthBrowserBindingError();
  }
  validate(binding, now);
  const plaintext = Buffer.from(JSON.stringify(binding), "utf8");
  if (plaintext.length > MAX_PAYLOAD_BYTES) throw new MetaOAuthBrowserBindingError();
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(AAD);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([
    Buffer.from([VERSION]), nonce, cipher.getAuthTag(), ciphertext
  ]).toString("base64url");
}

export function openMetaOAuthBrowserBinding(
  token: string,
  key: Buffer,
  expected: { readonly userId: string; readonly sessionBindingDigest: string },
  now: Date = new Date()
): MetaOAuthBrowserBinding {
  if (typeof token !== "string" || token.length < 1 || token.length > 4096 ||
      !Buffer.isBuffer(key) || key.length !== 32 ||
      !expected || !validText(expected.userId, 256) ||
      !/^[a-f0-9]{64}$/u.test(expected.sessionBindingDigest) ||
      !(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new MetaOAuthBrowserBindingError();
  }
  try {
    const envelope = Buffer.from(token, "base64url");
    if (envelope.toString("base64url") !== token ||
        envelope.length <= 1 + NONCE_BYTES + TAG_BYTES ||
        envelope.length > 1 + NONCE_BYTES + TAG_BYTES + MAX_PAYLOAD_BYTES ||
        envelope[0] !== VERSION) {
      throw new MetaOAuthBrowserBindingError();
    }
    const nonce = envelope.subarray(1, 1 + NONCE_BYTES);
    const tag = envelope.subarray(1 + NONCE_BYTES, 1 + NONCE_BYTES + TAG_BYTES);
    const ciphertext = envelope.subarray(1 + NONCE_BYTES + TAG_BYTES);
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const parsed: unknown = JSON.parse(plaintext.toString("utf8"));
    validate(parsed, now);
    if (parsed.initiatingUserId !== expected.userId ||
        parsed.sessionBindingDigest !== expected.sessionBindingDigest) {
      throw new MetaOAuthBrowserBindingError();
    }
    return Object.freeze({ ...parsed });
  } catch {
    throw new MetaOAuthBrowserBindingError();
  }
}
