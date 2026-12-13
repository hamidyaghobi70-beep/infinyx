import { createHmac } from "node:crypto";

export interface BuyerReceiptTokenContext {
  readonly storefrontSlug: string;
  readonly idempotencyKey: string;
  readonly requestDigest: string;
}

export function decodeBuyerReceiptTokenHmacKey(encoded: string): Buffer {
  if (typeof encoded !== "string" || !/^[A-Za-z0-9+/]{43}=$/u.test(encoded)) {
    throw new TypeError("Buyer receipt token HMAC key must be canonical base64.");
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new TypeError("Buyer receipt token HMAC key must decode to exactly 32 bytes.");
  }
  return key;
}

/**
 * Derives a stable, 256-bit, order-intent-bound bearer token. The caller stores
 * only SHA-256(token); the same idempotent request deterministically recovers
 * the same token without persisting its plaintext.
 */
export function createBuyerReceiptToken(
  context: BuyerReceiptTokenContext,
  encodedKey: string
): string {
  if (!context || typeof context.storefrontSlug !== "string" ||
      !/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/u.test(context.storefrontSlug) ||
      typeof context.idempotencyKey !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(context.idempotencyKey) ||
      typeof context.requestDigest !== "string" ||
      !/^[a-f0-9]{64}$/u.test(context.requestDigest)) {
    throw new TypeError("Buyer receipt token context is invalid.");
  }
  const key = decodeBuyerReceiptTokenHmacKey(encodedKey);
  return createHmac("sha256", key)
    .update([
      "rinovyx:buyer-payment-evidence:v1",
      context.storefrontSlug,
      context.idempotencyKey,
      context.requestDigest
    ].join("\n"), "utf8")
    .digest("hex");
}
