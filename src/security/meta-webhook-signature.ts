import { createHmac, timingSafeEqual } from "node:crypto";

const SIGNATURE_PREFIX = "sha256=";
const SHA256_HEX_LENGTH = 64;
const MAX_BODY_BYTES = 1024 * 1024;

/**
 * Verify Meta's X-Hub-Signature-256 against the exact raw HTTP request body.
 * Call this before JSON parsing. Never pass a reconstructed/serialized body.
 * Returns false for every malformed input and never throws for attacker input.
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  if (!Buffer.isBuffer(rawBody) || rawBody.byteLength > MAX_BODY_BYTES ||
      typeof signatureHeader !== "string" ||
      typeof appSecret !== "string" || appSecret.length < 32 ||
      appSecret.length > 512) return false;

  if (!signatureHeader.startsWith(SIGNATURE_PREFIX)) return false;
  const suppliedHex = signatureHeader.slice(SIGNATURE_PREFIX.length);
  if (!/^[a-f0-9]{64}$/iu.test(suppliedHex)) return false;

  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const supplied = Buffer.from(suppliedHex, "hex");
  return supplied.length === SHA256_HEX_LENGTH / 2 &&
    timingSafeEqual(expected, supplied);
}
