import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_TOKEN_BYTES = 8163; // Leaves room for the 29-byte version/nonce/tag envelope.
const AAD = Buffer.from("rinovyx:meta-provider:access-token:v1", "utf8");

/** Encrypt a provider access token for tenant-scoped storage. */
export function encryptMetaProviderAccessToken(token: string, key: Buffer): Buffer {
  if (typeof token !== "string" || token.length < 1 ||
      Buffer.byteLength(token, "utf8") > MAX_TOKEN_BYTES ||
      !Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError("Invalid Meta provider token encryption input.");
  }
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(AAD);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), ciphertext]);
}

/** Authenticates and decrypts a stored provider access token. */
export function decryptMetaProviderAccessToken(envelope: Buffer, key: Buffer): string {
  if (!Buffer.isBuffer(envelope) || envelope.length <= 1 + NONCE_BYTES + TAG_BYTES ||
      envelope.length > 1 + NONCE_BYTES + TAG_BYTES + MAX_TOKEN_BYTES ||
      envelope[0] !== 1 || !Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError("Invalid Meta provider token ciphertext.");
  }
  const nonce = envelope.subarray(1, 1 + NONCE_BYTES);
  const tag = envelope.subarray(1 + NONCE_BYTES, 1 + NONCE_BYTES + TAG_BYTES);
  const ciphertext = envelope.subarray(1 + NONCE_BYTES + TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  const token = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  if (!token || Buffer.byteLength(token, "utf8") > MAX_TOKEN_BYTES) {
    throw new TypeError("Invalid Meta provider token plaintext.");
  }
  return token;
}
