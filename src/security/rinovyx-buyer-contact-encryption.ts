import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

const KEY_ENV = "RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY";
const ENVELOPE_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
export type BuyerContactFieldPurpose = "name" | "email" | "phone" | "notes" | "address" | "sellerDeliveryAddress" | "postalCode";

export class BuyerContactEncryptionConfigurationError extends Error {
  constructor(message = "Buyer contact encryption is not configured.") {
    super(message);
    this.name = "BuyerContactEncryptionConfigurationError";
  }
}

function loadKey(): Buffer {
  const encoded = process.env[KEY_ENV];
  if (typeof encoded !== "string" || !encoded.trim()) {
    throw new BuyerContactEncryptionConfigurationError();
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== KEY_BYTES || key.toString("base64") !== encoded.trim()) {
    throw new BuyerContactEncryptionConfigurationError(
      "Buyer contact encryption key must be canonical base64 for exactly 32 bytes."
    );
  }
  return key;
}

/** AES-256-GCM envelope: v1.<12-byte-IV>.<16-byte-tag>.<ciphertext>, base64url encoded. */
export function encryptBuyerContactField(value: string | null, purpose: BuyerContactFieldPurpose): string | null {
  if (value === null) return null;
  const maximumLength = purpose === "postalCode" ? 10 : 1000;
  if (typeof value !== "string" || value.length > maximumLength) {
    throw new TypeError("Buyer contact field is outside the supported bounds.");
  }
  const key = loadKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`RINOVYX_BUYER_CONTACT_V1:${purpose}`, "utf8"));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    ENVELOPE_VERSION,
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url")
  ].join(".");
}

export function decryptBuyerContactField(envelope: string | null, purpose: BuyerContactFieldPurpose): string | null {
  if (envelope === null) return null;
  if (typeof envelope !== "string") throw new TypeError("Invalid buyer contact ciphertext.");
  const parts = envelope.split(".");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new TypeError("Unsupported buyer contact ciphertext version.");
  }
  if (!/^[A-Za-z0-9_-]{16}$/u.test(parts[1]!) ||
      !/^[A-Za-z0-9_-]{22}$/u.test(parts[2]!) ||
      !/^[A-Za-z0-9_-]*$/u.test(parts[3]!)) {
    throw new TypeError("Invalid buyer contact ciphertext encoding.");
  }
  const iv = Buffer.from(parts[1]!, "base64url");
  const tag = Buffer.from(parts[2]!, "base64url");
  const encrypted = Buffer.from(parts[3]!, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES ||
      iv.toString("base64url") !== parts[1] || tag.toString("base64url") !== parts[2] ||
      encrypted.toString("base64url") !== parts[3]) {
    throw new TypeError("Invalid buyer contact ciphertext envelope.");
  }
  const decipher = createDecipheriv("aes-256-gcm", loadKey(), iv);
  decipher.setAAD(Buffer.from(`RINOVYX_BUYER_CONTACT_V1:${purpose}`, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

/**
 * Deterministic bearer credential for one order-intent idempotency key.
 * HKDF domain separation prevents key reuse with contact encryption/digests.
 * The raw token is reproducible for safe idempotent retries; only its SHA-256
 * digest is persisted by the delivery-confirmation database function.
 */
export function createBuyerDeliveryConfirmationToken(orderId: string, idempotencyKey: string): string {
  if (typeof orderId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(orderId) ||
      typeof idempotencyKey !== "string" ||
      !/^[A-Za-z0-9._:-]{16,128}$/u.test(idempotencyKey)) {
    throw new TypeError("Invalid buyer delivery confirmation token input.");
  }
  const key = loadKey();
  const derivedKey = Buffer.from(hkdfSync(
    "sha256", key, Buffer.alloc(0), "RINOVYX_BUYER_DELIVERY_CONFIRMATION_TOKEN_V1", 32
  ));
  return createHmac("sha256", derivedKey)
    .update(orderId.toLowerCase(), "utf8")
    .update("\\0", "utf8")
    .update(idempotencyKey, "utf8")
    .digest("hex");
}

export interface BuyerContactFields {
  readonly name: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly notes: string | null;
  readonly address?: string | null;
  readonly postalCode?: string | null;
}

export interface EncryptedBuyerContactFields {
  readonly name: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly notes: string | null;
  readonly address: string | null;
  readonly postalCode: string | null;
}

export function encryptBuyerContact(fields: BuyerContactFields): EncryptedBuyerContactFields {
  return {
    name: encryptBuyerContactField(fields.name, "name")!,
    email: encryptBuyerContactField(fields.email, "email"),
    phone: encryptBuyerContactField(fields.phone, "phone"),
    notes: encryptBuyerContactField(fields.notes, "notes"),
    address: encryptBuyerContactField(fields.address ?? null, "address"),
    postalCode: encryptBuyerContactField(fields.postalCode ?? null, "postalCode")
  };
}

/**
 * Keyed digest prevents the idempotency table from retaining a dictionary-
 * attackable plain SHA-256 hash of names, phone numbers or email addresses.
 */
export function createBuyerContactRequestDigest(normalizedRequest: unknown): string {
  const key = loadKey();
  return createHmac("sha256", key)
    .update(Buffer.from(hkdfSync(
      "sha256",
      key,
      Buffer.alloc(0),
      "RINOVYX_ORDER_INTENT_DIGEST_V1",
      32
    )))
    .update(JSON.stringify(normalizedRequest), "utf8")
    .digest("hex");
}
