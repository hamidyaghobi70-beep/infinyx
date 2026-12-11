import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = 1;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_PLAINTEXT_BYTES = 4096;
const AAD = Buffer.from("rinovyx:meta-oauth:pkce-verifier:v1", "utf8");

/**
 * Authenticated encryption for short-lived Meta OAuth PKCE verifiers.
 * Uses the existing independently provisioned 32-byte transaction key.
 * The returned envelope is version || nonce || tag || ciphertext.
 */
export function encryptMetaOAuthCodeVerifier(
  plaintext: string,
  key: Buffer
): Buffer {
  if (typeof plaintext !== "string" || plaintext.length < 1 ||
      Buffer.byteLength(plaintext, "utf8") > MAX_PLAINTEXT_BYTES ||
      !Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError("Invalid Meta OAuth verifier encryption input.");
  }

  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, {
    authTagLength: TAG_BYTES
  });
  cipher.setAAD(AAD);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final()
  ]);
  return Buffer.concat([
    Buffer.from([VERSION]),
    nonce,
    cipher.getAuthTag(),
    ciphertext
  ]);
}

/** Decrypts only envelopes produced by the versioned Meta OAuth format. */
export function decryptMetaOAuthCodeVerifier(
  envelope: Buffer,
  key: Buffer
): string {
  if (!Buffer.isBuffer(envelope) ||
      envelope.length <= 1 + NONCE_BYTES + TAG_BYTES ||
      envelope.length > 1 + NONCE_BYTES + TAG_BYTES + MAX_PLAINTEXT_BYTES ||
      envelope[0] !== VERSION ||
      !Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError("Invalid Meta OAuth verifier ciphertext.");
  }

  const nonceStart = 1;
  const tagStart = nonceStart + NONCE_BYTES;
  const ciphertextStart = tagStart + TAG_BYTES;
  const nonce = envelope.subarray(nonceStart, tagStart);
  const tag = envelope.subarray(tagStart, ciphertextStart);
  const ciphertext = envelope.subarray(ciphertextStart);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce, {
    authTagLength: TAG_BYTES
  });
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final()
  ]).toString("utf8");
  if (plaintext.length < 1 ||
      Buffer.byteLength(plaintext, "utf8") > MAX_PLAINTEXT_BYTES) {
    throw new TypeError("Invalid Meta OAuth verifier plaintext.");
  }
  return plaintext;
}
